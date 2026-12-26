(* Energy-Charts publishes the same Polish measurements as a monthly chart.
   Store the original response and adapt only the requested Warsaw day in memory.
   The provider's chart manifest defines timestamps as period starts. *)
open Normalize

let base_url = "https://www.energy-charts.info/charts/power/data/pl/"
let is_chart = function `List _ -> true | _ -> false

let endpoint date =
  match Time.date_parts date with
  | Some (year, month, _) ->
      base_url ^ Printf.sprintf "month_%04d_%02d.json" year month
  | None -> invalid_arg "Invalid month"

let months =
  [|
    "January";
    "February";
    "March";
    "April";
    "May";
    "June";
    "July";
    "August";
    "September";
    "October";
    "November";
    "December";
  |]

let check ok =
  if not ok then invalid_arg "Unexpected Energy-Charts Poland chart"

let label key meta =
  match field key meta with
  | `List (entry :: _) -> field "en" entry
  | _ -> `Null

let generated_at meta =
  match field "date" meta with
  | `Int ms when ms > 0 -> (
      let instant = float_of_int (ms / 1000) in
      match Ptime.of_float_s instant with
      | Some _ ->
          Printf.sprintf "%s.%03dZ"
            (String.sub (Time.iso instant) 0 19)
            (ms mod 1000)
      | None -> invalid_arg "Invalid chart date")
  | _ -> invalid_arg "Missing chart date"

let mapping =
  ("Cross border electricity trading", "cross_border_electricity_trading")
  :: List.map (fun (id, name) -> (name, id)) (production_ids @ auxiliary_ids)

let daily ~date chart =
  let meta =
    match chart with first :: _ -> first | [] -> invalid_arg "Empty chart"
  in
  let year, month, first, last =
    match (Time.date_parts date, Time.bounds date) with
    | Some (y, m, _), Some (a, b) -> (y, m, a, b)
    | _ -> invalid_arg "Invalid date"
  in
  let title =
    Printf.sprintf "Public net electricity generation in Poland in %s %04d"
      months.(month - 1)
      year
  in
  check
    (label "chartTitle" meta = `String title
    && field "datasource" meta = `String "ENTSO-E"
    && field "timeZone" meta = `String "UTC"
    && field "xAxisFormat" meta = `String "unixTime"
    && label "y0AxisLabel" meta = `String "Power (MW)"
    && label "y1AxisLabel" meta = `String "Renewable share (%)");
  let axis = list (field "xAxisValues" meta) in
  let n = List.length axis in
  let minutes = if year = 2024 then 60 else 15 in
  let step = minutes * 60 in
  let start =
    fst (Option.get (Time.bounds (Printf.sprintf "%04d-%02d-01" year month)))
  in
  let month_end =
    let y, m = if month = 12 then (year + 1, 1) else (year, month + 1) in
    fst (Option.get (Time.bounds (Printf.sprintf "%04d-%02d-01" y m)))
  in
  check (n > 0 && start +. float_of_int (n * step) <= month_end);
  List.iteri
    (fun i ms -> check (ms = `Int ((int_of_float start + (i * step)) * 1000)))
    axis;
  let offset = int_of_float (first -. start) / step in
  let count = min (n - offset) (int_of_float (last -. first) / step) in
  check (count > 0);
  let columns =
    List.filter_map
      (fun item ->
        let name = field "name" item in
        match (field "yAxis" item, name) with
        | `Int 2, `List (entry :: _)
          when field "en" entry = `String "Day Ahead Auction (PL)" ->
            None
        | axis_id, _ ->
            let id =
              match
                Option.bind
                  (string (field "en" name))
                  (fun en -> List.assoc_opt en mapping)
              with
              | Some id -> id
              | None -> invalid_arg "Unknown chart series"
            in
            let share = String.starts_with ~prefix:"renewable_share_of_" id in
            let unit = if share then "%" else "MW" in
            check (axis_id = `Int (if share then 1 else 0));
            check (field "unit" item = `Null || field "unit" item = `String unit);
            check
              (field "xAxisValues" item = `Null
              || field "xAxisValues" item = `List axis);
            let values = list (field "data" item) in
            check (List.length values = n);
            let slice = List.take count (List.drop offset values) in
            Some (id, unit, Array.of_list slice))
      chart
  in
  let series =
    List.map
      (fun (id, unit, _) ->
        `Assoc [ ("id", `String id); ("unit", `String unit) ])
      columns
  in
  let data =
    List.init count (fun i ->
        let t = first +. float_of_int (i * step) in
        let values = List.map (fun (id, _, v) -> (id, v.(i))) columns in
        `Assoc
          [ ("timestamp", `String (Time.iso t)); ("values", `Assoc values) ])
  in
  `Assoc
    [
      ("schema_version", `String "2.0");
      ("country", `String "pl");
      ("endpoint", `String "public_power");
      ("unit", `String "MW");
      ("resolution", `String (if minutes = 60 then "PT1H" else "PT15M"));
      ("interval_minutes", `Int minutes);
      ("generated_at", `String (generated_at meta));
      ("series", `List series);
      ("data", `List data);
    ]

let day ~date = function
  | `List chart -> daily ~date chart
  | original -> original

let normalize ~date payload = public_power_v2 ~date (day ~date payload)

(* During an outage keep a prior reading if the chart would lose even one
   measured value. An explicit null in a fuel can still leave usable demand. *)
let usable ~date ~previous chart =
  let normalized = normalize ~date chart in
  let values = power_index normalized in
  let keep old fresh = Option.is_none old || Option.is_some fresh in
  let retains old =
    power_index (normalize ~date old)
    |> Hashtbl.to_seq
    |> Seq.for_all (fun (t, (mix, total, share, demand, pump)) ->
        match Hashtbl.find_opt values t with
        | None ->
            List.for_all Option.is_none [ total; share; demand; pump ]
            && List.for_all (fun (_, v) -> Option.is_none v) mix
        | Some (new_mix, new_total, new_share, new_demand, new_pump) ->
            keep total new_total && keep share new_share
            && keep demand new_demand && keep pump new_pump
            && List.for_all2 (fun (_, a) (_, b) -> keep a b) mix new_mix)
  in
  field "completeInventory" normalized = `Bool true
  && Hashtbl.to_seq_values values
     |> Seq.exists (fun (_, total, _, demand, _) ->
         Option.is_some total || Option.is_some demand)
  && Option.fold ~none:true ~some:retains previous
