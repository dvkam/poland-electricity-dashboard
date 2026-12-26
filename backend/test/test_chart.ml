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
      ("date", `Int 1790810400000);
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
      assert (field "providerGeneratedAt" (Store.source_json cached) <> `Null);
      assert ((read false).payload = `Null);
      now := !now +. 301.;
      primary := Ok (Power_chart.day ~date raw);
      let recovered = read true in
      assert (
        recovered.url = api && (not recovered.cached) && recovered.error = None);
      assert ((read true).url = api))
