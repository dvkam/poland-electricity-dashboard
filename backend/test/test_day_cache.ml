open Grid

let assert_response day validators status expected_body =
  let headers =
    Cohttp.Header.of_list
      (List.map (fun tag -> ("if-none-match", tag)) validators)
  in
  let request = Cohttp.Request.make ~headers (Uri.of_string "/api/v1/day") in
  let response, body = Lwt_main.run (Day_response.respond request day) in
  assert (Cohttp.Response.status response = status);
  let headers = Cohttp.Response.headers response in
  assert (Cohttp.Header.get headers "etag" = Some day.etag);
  assert (Cohttp.Header.get headers "cache-control" = Some "private, no-cache");
  assert (Lwt_main.run (Cohttp_lwt.Body.to_string body) = expected_body)

let () =
  let path = Filename.temp_file "day-cache-test" ".json" in
  Fun.protect
    ~finally:(fun () -> Sys.remove path)
    (fun () ->
      let cache = Day_cache.create ~capacity:2 in
      let t = ref 0. and count = ref 0 in
      let load_day ?(expiry = Some 10.) date =
        Lwt_main.run
          (Day_cache.load cache ~date ~paths:[ path ]
             ~now:(fun () -> !t)
             ~assemble:(fun () ->
               incr count;
               Lwt.return (string_of_int !count, expiry)))
      in
      let load ?expiry date = (load_day ?expiry date).body in
      assert (load "A" = "1" && load "A" = "1");
      let day = load_day "A" in
      assert_response day [] `OK "1";
      assert_response (load_day "A") [ day.etag ] `Not_modified "";
      assert_response day
        [ "\"other,tag\""; "\"another\", W/" ^ day.etag ]
        `Not_modified "";
      assert_response day [ " * " ] `Not_modified "";
      assert_response day [ "\"other\", *" ] `OK "1";
      (* Source snapshots replace the live file atomically, even for same-size revisions. *)
      let replacement =
        Filename.temp_file ~temp_dir:(Filename.dirname path) "revision" ".json"
      in
      Unix.rename replacement path;
      assert (load "A" = "2");
      assert_response (load_day "A") [ day.etag ] `OK "2";
      t := 10.;
      assert (load ~expiry:None "A" = "3" && load ~expiry:None "A" = "4");
      t := 0.;
      assert (
        load "A" = "5" && load "B" = "6" && load "A" = "5" && load "C" = "7");
      assert (load "B" = "8");
      let pending, resume = Lwt.wait () in
      let in_progress =
        Day_cache.load cache ~date:"D" ~paths:[ path ]
          ~now:(fun () -> !t)
          ~assemble:(fun () -> pending)
      in
      let replacement =
        Filename.temp_file ~temp_dir:(Filename.dirname path) "revision" ".json"
      in
      Unix.rename replacement path;
      Lwt.wakeup resume ("earlier revision", Some 10.);
      assert (
        (Lwt_main.run in_progress).body = "earlier revision" && load "D" = "9"))

let () =
  let date = "2026-10-25" in
  let now = Option.get (Time.parse_utc "2026-10-25T12:00:00Z") in
  let source =
    Store.
      {
        payload = `Null;
        fetched_at = Some now;
        cached = true;
        revalidating = false;
        error = None;
        url = "source";
        id = "prices";
      }
  in
  let deadline resources = Store.stable_until ~date ~now resources in
  assert (
    deadline [ source; { source with fetched_at = Some (now -. 20.) } ]
    = Some (now +. 280.));
  assert (deadline [ source; { source with revalidating = true } ] = None);
  assert (deadline [ source; { source with error = Some "unavailable" } ] = None);
  assert (deadline [ { source with cached = false } ] = None);
  assert (deadline [ { source with fetched_at = None } ] = None)

let () =
  let date = "2026-10-25" in
  let now = Option.get (Time.parse_utc "2026-10-25T12:00:00Z") in
  let price =
    Store.
      {
        payload = `Null;
        fetched_at = Some (now -. 290.);
        cached = true;
        revalidating = false;
        error = None;
        url = "source";
        id = "prices";
      }
  in
  let missing =
    {
      price with
      id = "generation";
      error = Some "HTTP 503";
      cached = false;
      fetched_at = None;
    }
  in
  let path = Store.cache_path ~directory:Store.directory ~date missing.id in
  let expires seconds reason resources =
    let retry key =
      if key = path then Some (now +. seconds, reason) else None
    in
    Store.stable_until ~retry ~date ~now resources
  in
  let deadline seconds = expires seconds "HTTP 503" [ price; missing ] in
  assert (deadline 30. = Some (now +. 10.));
  assert (deadline 5. = Some (now +. 5.));
  assert (deadline 0. = None);
  assert (expires 5. "HTTP 429" [ price; missing ] = None);
  assert (expires 5. "HTTP 503" [ missing ] = None);
  assert (
    expires 5. "HTTP 503" [ price; { missing with id = "guidance" } ] = None);
  assert (
    expires 5. "HTTP 503" [ price; { missing with revalidating = true } ] = None);
  assert (
    expires 5. "HTTP 503"
      [ price; { missing with cached = true; fetched_at = Some now } ]
    = None)

let () =
  let path = Filename.temp_file "partial-day" ".json" in
  let missing = path ^ ".absent" in
  Fun.protect
    ~finally:(fun () ->
      Sys.remove path;
      if Sys.file_exists missing then Sys.remove missing)
    (fun () ->
      let cache = Day_cache.create ~capacity:1 in
      let failure = ref (Some (5., "HTTP 503")) in
      let retry key = if key = missing then !failure else None in
      let clock = ref 0. and calls = ref 0 in
      let load () =
        let result =
          Lwt_main.run
            (Day_cache.load ~retry cache ~date:"A" ~paths:[ path; missing ]
               ~now:(fun () -> !clock)
               ~assemble:(fun () ->
                 incr calls;
                 Lwt.return (string_of_int !calls, Some 5.)))
        in
        result.body
      in
      assert (load () = "1" && load () = "1");
      failure := Some (5., "HTTP 429");
      assert (load () = "2");
      failure := Some (4., "HTTP 429");
      assert (load () = "3");
      failure := None;
      assert (load () = "4" && load () = "5");
      failure := Some (5., "HTTP 503");
      assert (load () = "6" && load () = "6");
      Out_channel.with_open_bin path (fun c -> output_string c "revised");
      assert (load () = "7");
      clock := 5.;
      assert (load () = "8");
      clock := 0.;
      assert (load () = "9" && load () = "9");
      (* Recovery before the deadline must bypass even a still-recorded failure. *)
      Out_channel.with_open_bin missing (fun c -> output_string c "recovered");
      assert (load () = "10" && load () = "11");
      failure := None;
      assert (load () = "12" && load () = "12"))
