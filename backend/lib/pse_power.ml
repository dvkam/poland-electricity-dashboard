(* PSE his-gen-pal-sire and his-wlk-cal are independent, end-stamped
   quarter-hour reports. Keep the two inventories separate until both have
   been validated, including any intervals split across pages. *)
open Normalize

let check condition =
  if not condition then invalid_arg "Invalid PSE power report"

let required key = function
  | `Assoc fields -> (
      match List.filter (fun (name, _) -> name = key) fields with
      | [ (_, value) ] -> value
      | _ -> invalid_arg ("Missing or repeated PSE field: " ^ key))
  | _ -> invalid_arg "Expected a PSE object"

let text key row =
  match required key row with
  | `String value -> value
  | _ -> invalid_arg ("Expected a PSE string: " ^ key)

(* The first business dates returned by his-gen-pal-sire for offshore wind
   (B18) and waste (B17). Absence before introduction is not a measured zero.
   Fold waste into Others, not Other renewables. No battery series is assumed. *)
let inventory date =
  [
    ("Biomass", [ "B01" ]);
    ("Fossil brown coal / lignite", [ "B02" ]);
    ("Fossil coal-derived gas", [ "B03" ]);
    ("Fossil gas", [ "B04" ]);
    ("Fossil hard coal", [ "B05" ]);
    ("Fossil oil", [ "B06" ]);
    ("Hydro pumped storage", [ "B10" ]);
    ("Hydro Run-of-River", [ "B11" ]);
    ("Hydro water reservoir", [ "B12" ]);
    ("Other renewables", [ "B15" ]);
    ("Solar", [ "B16" ]);
    ("Wind onshore", [ "B19" ]);
    ("Others", if date >= "2026-09-17" then [ "B20"; "B17" ] else [ "B20" ]);
  ]
  @ if date >= "2026-07-06" then [ ("Wind offshore", [ "B18" ]) ] else []

let fuel_mw value =
  let digits s =
    s <> "" && String.for_all (function '0' .. '9' -> true | _ -> false) s
  in
  match String.split_on_char ',' value with
  | [ whole; fraction ] when digits whole && digits fraction -> (
      match float_of_string_opt (whole ^ "." ^ fraction) with
      | Some mw when Float.is_finite mw ->
          (* Never let a malformed, underflowing decimal become a real zero. *)
          check
            (mw <> 0.
            || String.for_all (function '0' | ',' -> true | _ -> false) value);
          mw
      | _ -> invalid_arg "Invalid PSE fuel measurement")
  | _ -> invalid_arg "Expected a PSE decimal comma"

let matches_quarter period finish =
  let clock t = String.sub (Time.iso t) 11 5 in
  let first = clock (finish -. 900.) and last = clock finish in
  period = first ^ " - " ^ last
  || (last = "00:00" && period = first ^ " - 24:00")

type measurement = Fuel of string * float | Demand of float option

let parse_row ~date ~id ~codes row =
  check (text "business_date" row = date);
  let stamp = text "dtime_utc" row in
  let finish =
    match Option.bind (Time.parse_time stamp) Time.whole_seconds with
    | Some t when mod_float t 900. = 0. && Time.today (t -. 1.) = date -> t
    | _ -> invalid_arg "Invalid PSE power interval"
  in
  let publication =
    match Time.parse_time (text "publication_ts_utc" row) with
    | Some p -> p
    | None -> invalid_arg "Invalid PSE power publication"
  in
  let period = text "period_utc" row in
  let measurement =
    match id with
    | "fuel" ->
        (* Unlike his-wlk-cal, period_utc repeats the UTC endpoint. *)
        check (period = stamp);
        let code = text "alias_entsoe" row in
        check (List.mem code codes);
        Fuel (code, fuel_mw (text "value" row))
    | "system" -> (
        check (matches_quarter period finish);
        match required "demand" row with
        | `Null -> Demand None
        | value -> (
            match number value with
            | Some n when n >= 0. -> Demand (Some n)
            | _ -> invalid_arg "Invalid PSE demand"))
    | _ -> invalid_arg "Unknown PSE power report"
  in
  (finish -. 900., publication, measurement)

let validate_row ~date ~id =
  let codes = List.concat_map snd (inventory date) in
  fun (row : Yojson.Safe.t) ->
    try
      ignore (parse_row ~date ~id ~codes row);
      true
    with Invalid_argument _ -> false

let parse ~date (payload : Yojson.Safe.t) =
  check (Option.is_some (Time.date_parts date));
  let mapping = inventory date in
  let codes = List.concat_map snd mapping in
  let fuel = Hashtbl.create 100 and demand = Hashtbl.create 100 in
  let add id row =
    let start, publication, measurement = parse_row ~date ~id ~codes row in
    match measurement with
    | Fuel (code, mw) ->
        let previous, values =
          Option.value (Hashtbl.find_opt fuel start) ~default:(publication, [])
        in
        check
          (Ptime.equal previous publication && not (List.mem_assoc code values));
        Hashtbl.replace fuel start (publication, (code, mw) :: values)
    | Demand mw ->
        check (not (Hashtbl.mem demand start));
        Hashtbl.add demand start (publication, mw)
  in
  List.iter
    (fun id ->
      match required id payload with
      | `Null -> ()
      | report -> (
          match required "value" report with
          | `List (_ :: _ as rows) when field "nextLink" report = `Null ->
              List.iter (add id) rows
          | _ -> invalid_arg "Expected a nonempty, fully paginated PSE report"))
    [ "fuel"; "system" ];
  (* Only recognized, unique codes have reached this point. Reject an
     incomplete quarter even when every other quarter is complete. *)
  Hashtbl.iter
    (fun _ (_, values) ->
      check (List.length values = List.length codes);
      check
        (Float.is_finite
           (List.fold_left (fun total (_, v) -> total +. v) 0. values)))
    fuel;
  (mapping, fuel, demand)

(* Only complete measurements take part in the refresh and freshness checks. *)
let editions ~date ~id payload =
  let other = if id = "fuel" then "system" else "fuel" in
  let _, fuel, demand =
    parse ~date (`Assoc [ (id, payload); (other, `Null) ])
  in
  let versions = Hashtbl.create 100 in
  Hashtbl.iter
    (fun start (published, _) -> Hashtbl.add versions start published)
    fuel;
  Hashtbl.iter
    (fun start (published, mw) ->
      if Option.is_some mw then Hashtbl.add versions start published)
    demand;
  versions

let normalize ~date payload : Yojson.Safe.t =
  let mapping, fuel, demand = parse ~date payload in
  let slots = Time.slots date in
  let load start = Option.bind (Hashtbl.find_opt demand start) snd in
  let times =
    List.filter (fun t -> Hashtbl.mem fuel t || Option.is_some (load t)) slots
  in
  let series name get =
    `Assoc
      [
        ("name", `String name);
        ("data", `List (List.map (fun t -> json_number (get t)) times));
      ]
  in
  let production (name, members) =
    series name (fun t ->
        match Hashtbl.find_opt fuel t with
        | None -> None
        | Some (_, values) ->
            sum (List.map (fun code -> List.assoc_opt code values) members))
  in
  `Assoc
    [
      ("pse", `Bool true);
      ("unix_seconds", `List (List.map (fun t -> `Float t) times));
      ( "production_types",
        `List (series "Load" load :: List.map production mapping) );
      ("reportedPumpedOnly", `Bool true);
      ( "reportedOnshoreOnly",
        `Bool (not (List.mem_assoc "Wind offshore" mapping)) );
      ("completeInventory", `Bool true);
      ("interval_minutes", `Int 15);
    ]
