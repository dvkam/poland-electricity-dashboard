open Grid
open Normalize

let date = "2026-10-01"
let api = Archive.endpoint ~date "generation"
let backup = Power_chart.endpoint date
let start = fst (Option.get (Time.bounds date))
let label name = `Assoc [ ("en", `String name) ]

let times =
  List.init 2 (fun n -> `Int ((int_of_float start + (n * 900)) * 1000))

let chart ?(axis = times) ?(unit = "Power (MW)")
    ?(title = "Public net electricity generation in Poland in October 2026")
    ?(missing = "") () =
  let metadata =
    [
      ("xAxisValues", `List axis);
      ("xAxisFormat", `String "unixTime");
      ("timeZone", `String "UTC");
      ("date", `Int 1798277347727);
      ("datasource", `String "ENTSO-E");
      ("y0AxisLabel", `List [ label unit ]);
      ("y1AxisLabel", `List [ label "Renewable share (%)" ]);
      ("chartTitle", `List [ label title ]);
    ]
  in
  let series =
    List.mapi
      (fun n (id, name) ->
        let name =
          if name = "Trade" then "Cross border electricity trading" else name
        in
        let values = [ `Int 1; (if id = missing then `Null else `Int 2) ] in
        let y =
          if String.starts_with ~prefix:"renewable_share" id then 1 else 0
        in
        `Assoc
          ([ ("name", label name); ("yAxis", `Int y); ("data", `List values) ]
          @ if n = 0 then metadata else []))
      (production_ids @ auxiliary_ids)
  in
  `List
    (series
    @ [
        `Assoc
          [
            ("name", `List [ label "Day Ahead Auction (PL)" ]); ("yAxis", `Int 2);
          ];
      ])

let () =
  assert (
    backup
    = "https://www.energy-charts.info/charts/power/data/pl/month_2026_10.json");
  let raw = chart () in
  let partial = chart ~missing:"wind_offshore" () in
  let values = power_index (Power_chart.normalize ~date partial) in
  let _, total, _, demand, _ = Hashtbl.find values (int_of_float start + 900) in
  assert (total = None && demand = Some 2.);
  assert (Power_chart.usable ~date ~previous:None partial);
  assert (not (Power_chart.usable ~date ~previous:(Some raw) partial));
  assert (List.length (Archive.generation_intervals date raw) = 2);
  assert (Archive.row_count "generation" raw = 2);
  let rows = list raw in
  let previous extra =
    let add (key, value) =
      if key = "data" then (key, `List (list value @ [ extra ]))
      else (key, value)
    in
    match Power_chart.day ~date raw with
    | `Assoc fields -> `Assoc (List.map add fields)
    | _ -> assert false
  in
  let extra solar =
    `Assoc
      [
        ("timestamp", `String (Time.iso (start +. 1800.)));
        ( "values",
          `Assoc
            (List.map
               (fun (id, _) -> (id, if id = "solar" then solar else `Null))
               (production_ids @ auxiliary_ids)) );
      ]
  in
  assert (Power_chart.usable ~date ~previous:(Some (previous (extra `Null))) raw);
  assert (
    not
      (Power_chart.usable ~date
         ~previous:(Some (previous (extra (`Int 0))))
         raw));
  let wrong_unit =
    match rows with
    | `Assoc head :: tail ->
        `List (`Assoc (("unit", `String "GW") :: head) :: tail)
    | _ -> assert false
  in
  let bad =
    `Assoc
      [
        ("name", label "Solar forecast");
        ("data", `List [ `Int 1; `Int 2 ]);
        ("yAxis", `Int 0);
      ]
  in
  List.iter
    (fun invalid ->
      assert (not (Store.valid_payload ~date "generation" invalid)))
    [
      wrong_unit;
      chart ~unit:"Power (GW)" ();
      chart ~axis:(List.rev times) ();
      chart ~axis:[ List.hd times ] ();
      chart
        ~title:"Public net electricity generation in Germany in October 2026" ();
      `List (rows @ [ bad ]);
      `List (rows @ [ List.hd rows ]);
    ];
  assert (not (Store.valid_payload ~date:"2026-10-02" "generation" raw));
  let directory = Filename.temp_file "power-chart" "" in
  Sys.remove directory;
  Unix.mkdir directory 0o700;
  Fun.protect
    ~finally:(fun () ->
      Array.iter
        (fun f -> Sys.remove (Filename.concat directory f))
        (Sys.readdir directory);
      Unix.rmdir directory)
    (fun () ->
      let now = ref (start +. 7200.) in
      let fetches = ref [] in
      let primary = ref (Error (Store.Gateway_error 503)) in
      let fetch url =
        fetches := url :: !fetches;
        if url = backup then Lwt.return raw
        else (
          assert (url = api);
          match !primary with Ok v -> Lwt.return v | Error exn -> Lwt.fail exn)
      in
      let read enabled =
        let state =
          Store.refresh_state ~allow_chart:enabled ~now:(fun () -> !now) ()
        in
        Lwt_main.run
          (Store.get_using state ~directory ~fetch ~date ~id:"generation"
             ~url:api)
      in
      assert ((read false).error <> None && !fetches = [ api ]);
      primary := Error (Store.Retry_after (503, !now +. 600.));
      assert ((read true).error <> None && !fetches = [ api; api ]);
      primary := Error (Store.Gateway_error 503);
      let result = read true in
      assert (result.error = None && result.url = backup && not result.cached);
      let saved =
        Yojson.Safe.from_file (Store.cache_path ~directory ~date "generation")
      in
      assert (
        field "payload" saved = raw
        && field "endpoint" (field "source" saved) = `String backup);
      let cached = read true in
      assert (cached.cached && cached.url = backup && cached.payload = raw);
      assert (
        field "providerGeneratedAt" (Store.source_json cached)
        = `String "2026-12-26T09:29:07.727Z");
      let health allow_chart =
        let report =
          Store.archive_report ~allow_chart ~directory ~now:!now ()
        in
        list (field "feeds" report)
        |> List.find (fun f -> field "id" f = `String "generation")
      in
      assert (field "latestCompleteInterval" (health true) <> `Null);
      let disabled = health false in
      assert (
        field "latestCompleteInterval" disabled = `Null
        && field "lastSuccessfulFetch" disabled = `Null);
      assert (field "activeFiles" (field "disk" disabled) = `Int 1);
      Unix.putenv "ARCHIVE_READ_ONLY" "1";
      assert ((read false).payload = `Null);
      assert ((read true).payload = raw);
      Unix.putenv "ARCHIVE_READ_ONLY" "0";
      assert ((read false).payload = `Null);
      now := !now +. 301.;
      primary := Ok (Power_chart.day ~date raw);
      let recovered = read true in
      assert (
        recovered.url = api && (not recovered.cached) && recovered.error = None);
      assert ((read true).url = api))
