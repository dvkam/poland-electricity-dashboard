open Grid
open Normalize

let check name ok =
  if not ok then failwith name else Printf.printf "PASS %s\n%!" name

let date = "2026-12-25"
let base_codes = [ 1; 2; 3; 4; 5; 6; 10; 11; 12; 15; 16; 19; 20 ]
let codes = 17 :: 18 :: base_codes
let report rows = `Assoc [ ("value", `List rows) ]
let pair fuel system = `Assoc [ ("fuel", fuel); ("system", system) ]

let normalize ?(date = date) fuel system =
  Pse_power.normalize ~date (pair fuel system)

let points ?(date = date) power =
  Normalize.day ~date ~power ~flows:`Null ~prices:`Null ~guidance:`Null

let common date finish period =
  [
    ("business_date", `String date);
    ("dtime_utc", `String finish);
    ("period_utc", `String period);
    ("publication_ts_utc", `String "2026-12-26 01:00:00.123");
  ]

(* Synthetic readings: Bnn reports 1.001 times its code in MW. *)
let fuels date finish codes =
  List.map
    (fun code ->
      `Assoc
        (("alias_entsoe", `String (Printf.sprintf "B%02d" code))
        :: ("value", `String (Printf.sprintf "%d,%03d" code code))
        :: common date finish finish))
    codes

let demand finish period value =
  `Assoc (("demand", value) :: common date finish period)

let change key value = function
  | `Assoc fields -> `Assoc ((key, value) :: List.remove_assoc key fields)
  | _ -> assert false

let first = fuels date "2026-12-24 23:15:00" codes
let second = fuels date "2026-12-24 23:30:00" codes
let actual = demand "2026-12-24 23:15:00" "23:00 - 23:15" (`Float 234.125)
let pending = demand "2026-12-24 23:30:00" "23:15 - 23:30" `Null

let () =
  let power =
    normalize (report (List.rev first)) (report [ pending; actual ])
  in
  let point = List.hd (points power) in
  let mix = field "generation" point in
  check "all PSE fuel codes contribute once, including offshore and waste"
    (number (field "generationMw" point) = Some 159.159
    && List.for_all
         (fun (key, value) -> number (field key mix) = Some value)
         [
           ("coal", 5.005);
           ("lignite", 2.002);
           ("gas", 7.007);
           ("wind", 37.037);
           ("solar", 16.016);
           ("hydro", 23.023);
           ("biomass", 1.001);
           ("storage", 10.010);
           ("other", 58.058);
         ]);
  check
    "system demand joins on interval end, no inferred share or storage \
     consumption"
    (field "generationStart" point = `String "2026-12-24T23:00:00Z"
    && field "generationEnd" point = `String "2026-12-24T23:15:00Z"
    && number (field "demandMw" point) = Some 234.125
    && field "renewablePercent" point = `Null
    && field "pumpingMw" point = `Null);
  check "null demand never creates an interval"
    (List.length (list (field "unix_seconds" power)) = 1);
  let demand_only = List.hd (points (normalize `Null (report [ actual ]))) in
  check "demand survives a fuel outage without generation timestamps"
    (number (field "demandMw" demand_only) = Some 234.125
    && List.for_all
         (fun key -> field key demand_only = `Null)
         [ "generationMw"; "generationStart"; "generationEnd" ]);
  let fuel_only = List.hd (points (normalize (report first) `Null)) in
  check "fuel survives a system outage"
    (field "demandMw" fuel_only = `Null
    && number (field "generationMw" fuel_only) = Some 159.159);
  let zero = change "value" (`String "0,000") (List.hd first) in
  let power =
    normalize
      (report (second @ (zero :: List.tl first)))
      (report [ pending; actual ])
  in
  let day = points power in
  check "out of order quarters preserve zero measurements and staggered cutoffs"
    (number (field "generationMw" (List.hd day)) = Some 142.142
    && number (field "generationMw" (List.nth day 1)) = Some 159.159
    && field "demandMw" (List.nth day 1) = `Null)

let () =
  List.iter
    (fun (date, inventory, expected) ->
      let finish = date ^ " 00:15:00" in
      let power =
        normalize ~date (report (fuels date finish inventory)) `Null
      in
      check
        ("PSE inventory on " ^ date)
        (number (field "generationMw" (List.nth (points ~date power) 8))
        = Some expected))
    [
      ("2026-07-05", base_codes, 124.124);
      ("2026-07-06", 18 :: base_codes, 142.142);
      ("2026-09-16", 18 :: base_codes, 142.142);
      ("2026-09-17", codes, 159.159);
    ];
  List.iter
    (fun (date, start, finish, count, inventory) ->
      let midnight = Option.get (Time.parse_utc start) in
      let rows =
        List.init count (fun i ->
            fuels date
              (Time.iso (midnight +. float_of_int ((i + 1) * 900)))
              inventory)
      in
      let power =
        normalize ~date (report (List.concat (List.rev rows))) `Null
      in
      let day = points ~date power in
      check
        ("PSE quarters cover both Warsaw midnights on " ^ date)
        (List.length day = count
        && field "generationStart" (List.hd day) = `String start
        && field "generationEnd" (List.nth day (count - 1)) = `String finish
        && List.for_all (fun p -> field "generationMw" p <> `Null) day))
    [
      ( "2026-03-29",
        "2026-03-28T23:00:00Z",
        "2026-03-29T22:00:00Z",
        92,
        base_codes );
      ("2026-10-25", "2026-10-24T22:00:00Z", "2026-10-25T23:00:00Z", 100, codes);
    ]

let rejects payload =
  try
    ignore (Pse_power.normalize ~date payload);
    false
  with Invalid_argument _ -> true

let () =
  let row = List.hd first in
  let invalid key value = change key value row in
  let bad_fuels =
    List.map (invalid "value")
      [
        `Null;
        `Float 4.;
        `String "";
        `String "NaN";
        `String "-1,1";
        `String "1,2,3";
        `String "1,0e10";
        `String "0x1,2";
        `String "1,";
        `String ",1";
        `String (String.make 400 '9' ^ ",000");
        `String ("0," ^ String.make 400 '0' ^ "1");
      ]
    @ [
        invalid "alias_entsoe" (`String "B99");
        invalid "business_date" (`String "2026-12-24");
        invalid "publication_ts_utc" `Null;
        invalid "period_utc" (`String "23:00 - 23:15");
        List.hd (fuels date "2026-12-24 23:00:00" codes);
        List.hd (fuels date "2026-12-25 23:15:00" codes);
        List.hd (fuels date "2026-12-24 23:15:00.000000001" codes);
        List.hd (fuels date "2026-12-24 23:16:00" codes);
      ]
  in
  let valid = Pse_power.validate_row ~date in
  check "per-page and whole-report checks reject invalid fuels"
    (valid ~id:"fuel" row
    && List.for_all
         (fun bad ->
           (not (valid ~id:"fuel" bad))
           && rejects (pair (report (bad :: List.tl first)) `Null))
         bad_fuels);
  check "reject wrong demand type, non-finite values and incorrect periods"
    (valid ~id:"system" actual && valid ~id:"system" pending
    && valid ~id:"system"
         (demand "2026-12-25 00:00:00" "23:45 - 24:00" (`Int 5))
    && List.for_all
         (fun bad -> not (valid ~id:"system" bad))
         [
           change "demand" (`String "5") actual;
           change "demand" (`Float infinity) actual;
           change "demand" (`Float nan) actual;
           change "demand" (`Int (-1)) actual;
           change "period_utc" (`String "23:15 - 23:30") actual;
         ]);
  let revised =
    invalid "publication_ts_utc" (`String "2026-12-26 01:00:00.124")
  in
  let huge = `String ("1" ^ String.make 308 '0' ^ ",000") in
  check "reject fuel totals that overflow despite finite measurements"
    (rejects (pair (report (List.map (change "value" huge) first)) `Null));
  check "reject missing categories, duplicates and mixed subsecond revisions"
    (List.for_all
       (fun rows -> rejects (pair (report rows) `Null))
       [
         List.tl first;
         first @ List.tl second;
         row :: first;
         revised :: first;
         revised :: List.tl first;
       ]
    && rejects (pair `Null (report [ actual; actual ])));
  check "reject malformed, empty or partially paginated reports"
    (List.for_all rejects
       [
         `Null;
         `Assoc [];
         pair (report []) `Null;
         pair (report first) (`Assoc []);
         pair (change "nextLink" (`String "more") (report first)) `Null;
       ])

let () =
  let published = `String "2026-12-24 23:20:00" in
  let delayed rows =
    report (List.map (change "publication_ts_utc" published) rows)
  in
  List.iter
    (fun (id, rows) ->
      check
        ("PSE " ^ id ^ " lag uses publication even on a late download")
        (Archive.publication_delay_samples id ~date
           ~fetched_at:(Option.get (Time.parse_utc "2026-12-25 11:15:00"))
           (delayed rows)
        = [ 5. ]))
    [ ("fuel", first); ("system", [ pending; actual ]) ]
