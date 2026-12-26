open Grid
open Lwt.Infix

let date = "2026-10-25"
let url = "https://api.raporty.pse.pl/api/prices"
let next = url ^ "?page=2"

let page value =
  `Assoc
    [
      ( "value",
        `List
          [
            `Assoc
              [
                ("business_date", `String date);
                ("dtime_utc", `String "2026-10-25 19:15");
                ("period_utc", `String "19:00 - 19:15");
                ("rce_pln", `Int value);
                ("publication_ts_utc", `String "2026-10-25 20:00:00");
              ];
          ] );
    ]

let first =
  match page 1 with
  | `Assoc fields -> `Assoc (("nextLink", `String next) :: fields)
  | _ -> assert false

let with_directory test =
  let dir = Filename.temp_file "source-refresh" "" in
  Sys.remove dir;
  Unix.mkdir dir 0o700;
  Fun.protect
    ~finally:(fun () ->
      Array.iter (fun f -> Sys.remove (Filename.concat dir f)) (Sys.readdir dir);
      Unix.rmdir dir)
    (fun () -> test dir)

let () =
  with_directory (fun directory ->
      let now = ref 1_800_000_000. in
      let state = Store.refresh_state ~now:(fun () -> !now) ~timeout:0.06 () in
      let pages = ref [] and recovering = ref false in
      let fetch address =
        pages := address :: !pages;
        if !recovering then Lwt.return (page 20)
        else if address = url then Lwt.return first
        else Lwt_unix.sleep 5. >|= fun () -> page 2
      in
      let get () =
        Store.get_using state ~directory ~fetch ~date ~id:"prices" ~url
      in
      let callers = List.init 10 (fun _ -> get ()) in
      let abandoned = List.hd callers in
      Lwt.cancel abandoned;
      let failures =
        Lwt_main.run
          (Lwt_unix.with_timeout 1. (fun () -> Lwt.all (List.tl callers)))
      in
      assert (!pages = [ next; url ]);
      assert (
        List.for_all
          (fun (r : Store.resource) ->
            r.error = Some "Upłynął czas na pobranie raportu."
            && r.payload = `Null)
          failures);
      assert (
        (Lwt_main.run (get ())).error = (List.hd failures).error
        && !pages = [ next; url ]);
      now := !now +. 31.;
      recovering := true;
      let fresh = Lwt_main.run (get ()) in
      assert (
        fresh.payload = page 20
        && fresh.error = None
        && !pages = [ url; next; url ]))

let () =
  with_directory (fun directory ->
      let path = Store.cache_path ~directory ~date "prices" in
      Store.save path (page 7) 1.;
      let now = ref 1_800_000_000. in
      let state = Store.refresh_state ~now:(fun () -> !now) () in
      let pending, resume = Lwt.task () in
      let calls = ref 0 in
      let fetch _ =
        incr calls;
        pending
      in
      let get fetch =
        Store.get_using state ~directory ~fetch ~date ~id:"prices" ~url
      in
      let day resource =
        Store.day_response date [ resource ]
        |> Yojson.Safe.to_string |> Day_cache.representation
      in
      let healthy =
        Store.
          {
            payload = page 7;
            fetched_at = Some 1.;
            cached = true;
            revalidating = false;
            error = None;
            url;
            id = "prices";
          }
      in
      let validator resource = (day resource).etag in
      let old_tag = validator healthy in
      let pending_tag = validator { healthy with revalidating = true } in
      assert (pending_tag <> old_tag);
      for _ = 1 to 10 do
        let stale = Lwt_main.run (get fetch) in
        assert (
          stale.cached && stale.revalidating && stale.fetched_at = Some 1.
          && stale.payload = page 7
          && stale.error = None);
        assert (validator stale = pending_tag)
      done;
      assert (!calls = 1);
      Lwt.wakeup_exn resume (Store.Retry_after (429, !now +. 90.));
      now := !now +. 45.;
      let blocked = Lwt_main.run (get fetch) in
      assert (
        blocked.cached
        && blocked.error
           = Some "Źródło zwróciło HTTP 429. Pokazujemy ostatni dostępny zapis."
        && !calls = 1);
      let failed_tag = validator blocked in
      assert (failed_tag <> old_tag && failed_tag <> pending_tag);
      now := !now +. 46.;
      let fresh =
        Lwt_main.run
          (get (fun _ ->
               incr calls;
               Lwt.return (page 12)))
      in
      assert (fresh.payload = page 12 && fresh.error = None && !calls = 2);
      let cached = Lwt_main.run (get fetch) in
      assert (
        cached.cached && cached.error = None
        && cached.payload = page 12
        && !calls = 2);
      assert (not (Day_cache.matches (day fresh) [ failed_tag ]));
      assert (not (Day_cache.matches (day cached) [ old_tag ]));
      assert (not (Day_cache.matches (day cached) [ validator fresh ]));
      let tag = validator cached in
      assert (Day_cache.matches (day (Lwt_main.run (get fetch))) [ tag ]);
      assert (
        not (Day_cache.matches (day { cached with payload = page 15 }) [ tag ]));
      assert (
        not
          (Day_cache.matches
             (day { cached with error = blocked.error })
             [ tag ]));
      assert (
        not
          (Day_cache.matches
             (day { cached with fetched_at = Some (!now +. 1.) })
             [ tag ])))

let () =
  assert (Store.retry_time ~now:100. "75" = Some 175.);
  assert (
    Store.retry_time ~now:0. "Fri, 20 Nov 2026 14:00:00 GMT"
    = Time.parse_utc "2026-11-20T14:00:00Z");
  assert (Store.retry_time ~now:0. "invalid" = None)

let () =
  Lwt_main.run
    (let gzip body = Lwt_process.pmap ("gzip", [| "gzip"; "-c" |]) body in
     let json = {|{"value":[1,2,3]}|} in
     let padded size = json ^ String.make (size - String.length json) ' ' in
     gzip json >>= fun compressed ->
     gzip (padded 8_000_000) >>= fun at_limit ->
     gzip (padded 8_000_001) >>= fun oversized ->
     let addr = Unix.ADDR_INET (Unix.inet_addr_loopback, 0) in
     let socket =
       Lwt_unix.socket ~cloexec:true Unix.PF_INET Unix.SOCK_STREAM 0
     in
     let respond _ (input, output) =
       Lwt_io.read_line input >>= fun request ->
       let rec read_headers accepts_gzip =
         Lwt_io.read_line input >>= function
         | "" -> Lwt.return accepts_gzip
         | line ->
             let advertises_gzip =
               match String.split_on_char ':' (String.lowercase_ascii line) with
               | [ "accept-encoding"; encodings ] ->
                   List.mem "gzip"
                     (List.map String.trim (String.split_on_char ',' encodings))
               | _ -> false
             in
             read_headers (accepts_gzip || advertises_gzip)
       in
       read_headers false >>= fun accepts_gzip ->
       let gzipped status headers body =
         if accepts_gzip then
           (status, "Content-Encoding: gzip\r\n" ^ headers, body)
         else ("406 Not Acceptable", "", "")
       in
       let status, headers, body =
         match String.split_on_char ' ' request with
         | "GET" :: "/redirect" :: _ -> ("302 Found", "Location: /gzip\r\n", "")
         | "GET" :: "/gzip" :: _ -> gzipped "200 OK" "" compressed
         | "GET" :: "/at-limit" :: _ -> gzipped "200 OK" "" at_limit
         | "GET" :: "/oversized" :: _ -> gzipped "200 OK" "" oversized
         | "GET" :: "/retry" :: _ ->
             gzipped "429 Too Many Requests" "Retry-After: 75\r\n" compressed
         | _ -> ("404 Not Found", "", "")
       in
       Lwt_io.fprintf output
         "HTTP/1.1 %s\r\nConnection: close\r\nContent-Length: %d\r\n%s\r\n%s"
         status (String.length body) headers body
       >>= fun () -> Lwt_io.flush output
     in
     Lwt_io.establish_server_with_client_address ~fd:socket addr respond
     >>= fun server ->
     Lwt.finalize
       (fun () ->
         let port =
           match Lwt_unix.getsockname socket with
           | Unix.ADDR_INET (_, port) -> port
           | _ -> assert false
         in
         let fetch path =
           Lwt_unix.with_timeout 5. (fun () ->
               Store.request (Printf.sprintf "http://127.0.0.1:%d%s" port path))
         in
         let expected = Yojson.Safe.from_string json in
         fetch "/redirect" >>= fun payload ->
         assert (payload = expected);
         fetch "/at-limit" >>= fun payload ->
         assert (payload = expected);
         Lwt.try_bind
           (fun () -> fetch "/oversized")
           (fun _ -> assert false)
           (function
             | Store.Source_error _ -> Lwt.return_unit | exn -> Lwt.fail exn)
         >>= fun () ->
         let before = Unix.gettimeofday () in
         Lwt.try_bind
           (fun () -> fetch "/retry")
           (fun _ -> assert false)
           (function
             | Store.Retry_after (429, until) ->
                 assert (
                   until >= before +. 75.
                   && until <= Unix.gettimeofday () +. 75.);
                 Lwt.return_unit
             | exn -> Lwt.fail exn))
       (fun () -> Lwt_io.shutdown_server server))

let () =
  with_directory (fun directory ->
      let id = "system" in
      let url = Archive.endpoint ~date id in
      let edition published value =
        `Assoc
          [
            ( "value",
              `List
                [
                  `Assoc
                    [
                      ("business_date", `String date);
                      ("dtime_utc", `String "2026-10-25 12:15:00");
                      ("period_utc", `String "12:00 - 12:15");
                      ("publication_ts_utc", `String published);
                      ("demand", value);
                    ];
                ] );
          ]
      in
      let prior = edition "2026-10-25 13:15:00.002" (`Int 101) in
      let path = Store.cache_path ~directory ~date id in
      Store.save path prior 1.;
      let get payload =
        let fetch _ = Lwt.return payload in
        Lwt_main.run (Store.get_with ~directory ~date ~id ~url ~fetch)
      in
      let older = get (edition "2026-10-25 13:15:00.001" (`Int 99)) in
      assert (older.payload = prior && Option.is_some older.error);
      let missing = get (edition "2026-10-25 13:15:00.003" `Null) in
      assert (missing.payload = prior && Option.is_some missing.error);
      let corrected = edition "2026-10-25 13:15:00.003" (`Int 98) in
      let fresh = get corrected in
      assert (fresh.payload = corrected && fresh.error = None))
