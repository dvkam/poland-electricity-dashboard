open Lwt.Infix

type resource = {
  payload : Yojson.Safe.t;
  fetched_at : float option;
  cached : bool;
  revalidating : bool;
  error : string option;
  url : string;
  id : string;
}

let directory =
  Option.value
    ~default:(if Archive.pse_primary then "../data-pse" else "../data")
    (Sys.getenv_opt "DATA_DIR")

let archive_read_only () =
  match Sys.getenv_opt "ARCHIVE_READ_ONLY" with
  | Some "1" | Some "true" | Some "yes" -> true
  | _ -> false

let ensure_directory path =
  try Unix.mkdir path 0o750
  with Unix.Unix_error (Unix.EEXIST, _, _) when Sys.is_directory path -> ()

exception Source_error of string
exception Gateway_error of int
exception Retry_after of int * float

let retry_time ~now value =
  let value = String.trim value in
  match int_of_string_opt value with
  | Some seconds when seconds >= 0 -> Some (now +. float_of_int seconds)
  | _ -> (
      let months =
        [
          "Jan";
          "Feb";
          "Mar";
          "Apr";
          "May";
          "Jun";
          "Jul";
          "Aug";
          "Sep";
          "Oct";
          "Nov";
          "Dec";
        ]
      in
      try
        Scanf.sscanf value "%3s, %d %s %d %d:%d:%d GMT%!"
          (fun _ day month year hour minute second ->
            match List.find_index (( = ) month) months with
            | None -> None
            | Some m ->
                Option.map Ptime.to_float_s
                  (Ptime.of_date_time
                     ((year, m + 1, day), ((hour, minute, second), 0))))
      with Scanf.Scan_failure _ | End_of_file | Failure _ -> None)

let decode_response status body =
  if status < 200 || status >= 300 then
    raise (Source_error (Printf.sprintf "Źródło zwróciło HTTP %d." status));
  try Yojson.Safe.from_string body
  with _ -> raise (Source_error "Źródło zwróciło nieprawidłowy JSON.")

let known_flow_section code =
  List.exists
    (fun partner -> code = partner ^ "-PL" || code = "PL-" ^ partner)
    ("UA_DOB" :: Normalize.border_codes)

let matches_pse_quarter row finish =
  match Normalize.field "period_utc" row with
  | `String period -> Pse_power.matches_quarter period finish
  | _ -> false

let valid_pse_row ~date id row =
  let open Normalize in
  let nullable key valid =
    match row with
    | `Assoc fields -> (
        match List.assoc_opt key fields with
        | Some `Null -> true
        | Some value -> valid value
        | None -> false)
    | _ -> false
  in
  let numeric key = nullable key (fun value -> Option.is_some (number value)) in
  let valid_period =
    let instant =
      Option.bind (string (field "dtime_utc" row)) Time.parse_time
    in
    match Option.bind instant Time.whole_seconds with
    | None -> false
    | Some t when id = "guidance" ->
        Time.today t = date && mod_float t 3600. = 0.
    | Some t ->
        Time.today (t -. 1.) = date
        && mod_float t 900. = 0.
        && matches_pse_quarter row t
  in
  field "business_date" row = `String date
  && valid_period
  && Option.is_some (timestamp "publication_ts_utc" row)
  &&
  match id with
  | "prices" -> numeric "rce_pln"
  | "flows" -> (
      match string (field "section_code" row) with
      | Some code when known_flow_section code ->
          nullable "value" (fun v ->
              match number v with
              | Some n ->
                  if String.starts_with ~prefix:"PL-" code then n <= 0.
                  else n >= 0.
              | None -> false)
      | _ -> false)
  | "guidance" ->
      field "is_active" row = `Bool true
      && nullable "usage_fcst" (fun v ->
          match number v with
          | Some n -> Float.floor n = n && n >= 0. && n <= 3.
          | None -> false)
  | _ -> false

let validate_page ~date id payload =
  let payload =
    if id = "generation" then
      try Power_chart.normalize ~date payload
      with Invalid_argument _ ->
        raise
          (Source_error
             "Nieobsługiwany format, jednostka lub okres danych produkcji.")
    else payload
  in
  let key = if id = "generation" then "unix_seconds" else "value" in
  match Normalize.field key payload with
  | `List [] ->
      raise
        (Source_error "Źródło nie opublikowało jeszcze danych dla tego dnia.")
  | `List rows when id <> "generation" ->
      let valid =
        match id with
        | "fuel" | "system" -> Pse_power.validate_row ~date ~id
        | _ -> valid_pse_row ~date id
      in
      if not (List.for_all valid rows) then
        raise (Source_error "Raport PSE zawiera nieprawidłowy wiersz lub datę.")
  | `List _ -> (
      match Normalize.field "production_types" payload with
      | `List (_ :: _) -> ()
      | _ ->
          raise (Source_error "Odpowiedź źródła nie zawiera serii produkcji."))
  | _ -> raise (Source_error "Odpowiedź źródła ma niezgodny format.")

(* PSE can split a quarter across pages. Check its fuel inventory only
   after assembling the complete response, including when reading a cache. *)
let report_editions ~date id payload =
  try Pse_power.editions ~date ~id payload
  with Invalid_argument _ ->
    raise (Source_error "Raport PSE zawiera niespójne dane.")

let validate ~date id payload =
  validate_page ~date id payload;
  if id = "fuel" || id = "system" then (
    if Normalize.field "nextLink" payload <> `Null then
      raise (Source_error "Niepełny raport PSE.");
    if Hashtbl.length (report_editions ~date id payload) = 0 then
      raise
        (Source_error "Źródło nie opublikowało jeszcze danych dla tego dnia."))

let require_displayed_section id payload =
  if id = "flows" then begin
    let displayed row =
      match Normalize.string (Normalize.field "section_code" row) with
      | Some code ->
          List.exists
            (fun border -> code = border ^ "-PL" || code = "PL-" ^ border)
            Normalize.border_codes
      | None -> false
    in
    if
      not
        (List.exists displayed
           (Normalize.list (Normalize.field "value" payload)))
    then
      raise
        (Source_error "Raport PSE nie zawiera danych o wyświetlanych granicach.")
  end

let valid_payload ~date id payload =
  try
    validate ~date id payload;
    require_displayed_section id payload;
    true
  with Source_error _ | Invalid_argument _ -> false

let enabled_payload ~allow_chart ~date id payload =
  (allow_chart || not (Power_chart.is_chart payload))
  && valid_payload ~date id payload

let archive_report ?(allow_chart = true) =
  Archive.monitor_json ~is_valid:(enabled_payload ~allow_chart)

let restore_day = Archive.restore_day ~is_valid:valid_payload

let persist persist_fn payload fetched_at =
  try
    persist_fn payload fetched_at;
    None
  with exn ->
    prerr_endline ("Cache write failed: " ^ Printexc.to_string exn);
    Some "Dane pobrano, ale nie udało się zapisać lokalnej kopii."

let request url =
  let max_body_bytes = 8_000_000 in
  let argv =
    [|
      "curl";
      "--silent";
      "--show-error";
      "--location";
      "--compressed";
      "--write-out";
      "%{stderr}\n%{http_code} %header{retry-after}";
      "--max-time";
      "25";
      "--connect-timeout";
      "8";
      "--max-filesize";
      string_of_int max_body_bytes;
      url;
    |]
  in
  let process = Lwt_process.open_process_full ("curl", argv) in
  Lwt.finalize
    (fun () ->
      let stderr = Lwt_io.read process#stderr in
      let body = Buffer.create 4096 in
      let chunk = Bytes.create 65536 in
      let rec read_body remaining =
        Lwt_io.read_into process#stdout chunk 0
          (min (Bytes.length chunk) (remaining + 1))
        >>= function
        | 0 -> Lwt.return_unit
        | length when length > remaining ->
            Lwt.fail
              (Source_error "Odpowiedź źródła przekroczyła limit rozmiaru.")
        | length ->
            Buffer.add_subbytes body chunk 0 length;
            read_body (remaining - length)
      in
      read_body max_body_bytes >>= fun () ->
      stderr >>= fun stderr ->
      process#status >>= function
      | Unix.WEXITED 0 -> (
          let split = String.rindex stderr '\n' in
          let status = int_of_string (String.sub stderr (split + 1) 3) in
          let retry =
            String.sub stderr (split + 5) (String.length stderr - split - 5)
          in
          match (status, retry_time ~now:(Unix.gettimeofday ()) retry) with
          | (429 | 503), Some until -> Lwt.fail (Retry_after (status, until))
          | (502 | 503 | 504), None -> Lwt.fail (Gateway_error status)
          | _ -> Lwt.return (decode_response status (Buffer.contents body)))
      | _ ->
          prerr_endline ("Source transport failed: " ^ url ^ " " ^ stderr);
          Lwt.fail
            (Source_error
               "Nie udało się połączyć ze źródłem (sieć lub limit czasu)."))
    (fun () ->
      (match process#state with
      | Lwt_process.Running -> process#terminate
      | _ -> ());
      process#close >|= fun _ -> ())

(* The service percent-encodes quotes in pagination links even when the
   initial request used literal quotes. Compare decoded filters. *)
let same_report ~date ~id next =
  let base = Uri.of_string (Archive.endpoint ~date id) in
  let page = Uri.of_string next in
  Uri.path page = Uri.path base
  && Uri.get_query_param page "$filter" = Uri.get_query_param base "$filter"

let rec paginated ~fetch ~date ~id ?(remaining = 20) url =
  fetch url >>= fun payload ->
  validate_page ~date id payload;
  match Normalize.field "nextLink" payload with
  | `String next
    when remaining > 0
         && String.starts_with ~prefix:"https://api.raporty.pse.pl/api/" next
         && ((id <> "fuel" && id <> "system") || same_report ~date ~id next) ->
      paginated ~fetch ~date ~id ~remaining:(remaining - 1) next >|= fun rest ->
      `Assoc
        [
          ( "value",
            `List
              (Normalize.list (Normalize.field "value" payload)
              @ Normalize.list (Normalize.field "value" rest)) );
        ]
  | `Null -> Lwt.return payload
  | _ -> Lwt.fail_with "Niepełna odpowiedź źródła"

let read path =
  Option.map
    (fun (payload, fetched_at, _, _, _) -> (payload, fetched_at))
    (Archive.read_file path)

let save ?(endpoint = "") path payload fetched =
  let source =
    match Archive.identity_of_path path with
    | Some identity -> Archive.source_attribution_json ~endpoint identity.feed
    | None -> `Null
  in
  let envelope =
    `Assoc
      [
        ("schemaVersion", `Int 2);
        ("fetchedAt", `Float fetched);
        ("retrievedAt", `String (Time.iso fetched));
        ("source", source);
        ("payloadDigest", `String (Archive.payload_digest payload));
        ("payload", payload);
      ]
  in
  (* Exclusive unique names preserve revisions even within the same second.
     Archive first so a successful cache replacement always has a snapshot. *)
  let _, channel =
    Filename.open_temp_file ~temp_dir:(Filename.dirname path)
      (Filename.basename path ^ "." ^ Printf.sprintf "%.6f" fetched ^ "-")
      ".json"
  in
  Fun.protect
    ~finally:(fun () -> close_out_noerr channel)
    (fun () ->
      Yojson.Safe.to_channel channel envelope;
      flush channel);
  let temporary = path ^ ".tmp" in
  Yojson.Safe.to_file temporary envelope;
  Unix.rename temporary path

(* Yesterday can still receive late measurements and revisions. Derive its
   calendar date from Warsaw midnight rather than subtracting a 24-hour day. *)
let cache_ttl ~date ~now =
  let today = Time.today now in
  let yesterday =
    match Time.bounds today with
    | Some (midnight, _) -> Time.today (midnight -. 1.)
    | None -> assert false
  in
  if date = today || date = yesterday then 300. else 21600.

let cache_path ~directory ~date id =
  let prefix = if id = "generation" then "generation-v2" else id in
  Filename.concat directory (prefix ^ "-" ^ date ^ ".json")

type flight = { result : resource Lwt.t; stale : resource option }

type refresh_state = {
  allow_chart : bool;
  flights : (string, flight) Hashtbl.t;
  chart_retries : (string, float) Hashtbl.t;
  mutable failures : (string * (float * string)) list;
  now : unit -> float;
  timeout : float;
}

let refresh_state ?(allow_chart = false) ?(now = Unix.gettimeofday)
    ?(timeout = 40.) () =
  {
    allow_chart;
    flights = Hashtbl.create 16;
    chart_retries = Hashtbl.create 4;
    failures = [];
    now;
    timeout;
  }

let serve_flight flight =
  match (flight.stale, Lwt.state flight.result) with
  | Some stale, Lwt.Sleep -> Lwt.return stale
  | _ -> Lwt.protected flight.result

let actual_url ~date ~id ~url payload =
  match (id, payload) with
  | "generation", `List _ -> Power_chart.endpoint date
  | _ -> url

(* One monthly chart can serve multiple day caches. A Retry-After for its URL
   applies to all of them, but never to the separate daily API. *)
let chart_retry state url =
  Option.value ~default:0. (Hashtbl.find_opt state.chart_retries url)

let fetch_chart state ~fetch ~date ~status previous =
  let failure = Gateway_error status in
  let backup = Power_chart.endpoint date in
  if chart_retry state backup > state.now () then Lwt.fail failure
  else (
    Hashtbl.remove state.chart_retries backup;
    prerr_endline
      (Printf.sprintf "Energy-Charts API HTTP %d. Checking %s" status backup);
    Lwt.catch
      (fun () ->
        fetch backup >|= fun payload ->
        (match payload with `List _ -> () | _ -> raise failure);
        validate ~date "generation" payload;
        if
          not
            (Power_chart.usable ~date
               ~previous:(Option.map (fun old -> old.payload) previous)
               payload)
        then raise failure;
        payload)
      (function
        | Lwt.Canceled -> Lwt.fail Lwt.Canceled
        | Retry_after (_, until) ->
            let deadline = max (state.now () +. 1.) until in
            Hashtbl.replace state.chart_retries backup
              (max (chart_retry state backup) deadline);
            Lwt.fail failure
        | exn ->
            prerr_endline ("Chart unavailable: " ^ Printexc.to_string exn);
            Lwt.fail failure))

let fetch_feed state ~fetch ~date ~id ~url previous =
  if id = "fuel" || id = "system" then (
    paginated ~fetch ~date ~id url >|= fun payload ->
    let editions = report_editions ~date id payload in
    if Hashtbl.length editions = 0 then
      raise
        (Source_error "Źródło nie opublikowało jeszcze danych dla tego dnia.");
    Option.iter
      (fun old ->
        Hashtbl.iter
          (fun start published ->
            match Hashtbl.find_opt editions start with
            | Some fresh when Ptime.compare fresh published >= 0 -> ()
            | Some _ ->
                raise (Source_error "API zwróciło starszą wersję raportu PSE.")
            | None ->
                raise
                  (Source_error
                     "API nie zwróciło wszystkich zapisanych pomiarów."))
          (report_editions ~date id old.payload))
      previous;
    payload)
  else if id <> "generation" then paginated ~fetch ~date ~id url
  else
    Lwt.catch
      (fun () ->
        fetch url >|= fun payload ->
        (match payload with
        | `List _ -> raise (Source_error "Nieznany format danych API.")
        | _ -> ());
        validate ~date id payload;
        (match previous with
        | Some { payload = `List _ as chart; _ }
          when not (Power_chart.usable ~date ~previous:(Some chart) payload) ->
            raise
              (Source_error "API nie zwróciło wszystkich zapisanych pomiarów.")
        | _ -> ());
        payload)
      (function
        | Gateway_error status when state.allow_chart ->
            fetch_chart state ~fetch ~date ~status previous
        | exn -> Lwt.fail exn)

let get_using state ~directory ~fetch ~date ~id ~url =
  let path = cache_path ~directory ~date id in
  match Hashtbl.find_opt state.flights path with
  | Some flight -> serve_flight flight
  | None -> (
      let previous =
        Option.bind (read path) (fun (payload, t) ->
            if enabled_payload ~allow_chart:state.allow_chart ~date id payload
            then
              Some
                {
                  payload;
                  fetched_at = Some t;
                  cached = true;
                  revalidating = false;
                  error = None;
                  url = actual_url ~date ~id ~url payload;
                  id;
                }
            else None)
      in
      let now = state.now () in
      let fallback reason =
        match previous with
        | Some old ->
            {
              old with
              error = Some (reason ^ " Pokazujemy ostatni dostępny zapis.");
            }
        | None ->
            {
              payload = `Null;
              fetched_at = None;
              cached = false;
              revalidating = false;
              error = Some reason;
              url;
              id;
            }
      in
      state.failures <-
        List.filter (fun (_, (until, _)) -> until > now) state.failures;
      match (previous, List.assoc_opt path state.failures) with
      | Some old, _ when archive_read_only () -> Lwt.return old
      | None, _ when archive_read_only () ->
          Lwt.return (fallback "Przywrócone archiwum nie zawiera tego odczytu.")
      | Some ({ fetched_at = Some t; _ } as old), _
        when now -. t < cache_ttl ~date ~now ->
          Lwt.return old
      | _, Some (_, reason) -> Lwt.return (fallback reason)
      | _ ->
          let result =
            Lwt.catch
              (fun () ->
                Lwt_unix.with_timeout state.timeout (fun () ->
                    fetch_feed state ~fetch ~date ~id ~url previous)
                >|= fun payload ->
                let url = actual_url ~date ~id ~url payload in
                require_displayed_section id payload;
                let fetched_at = state.now () in
                let error =
                  persist (save ~endpoint:url path) payload fetched_at
                in
                state.failures <- List.remove_assoc path state.failures;
                {
                  payload;
                  fetched_at = Some fetched_at;
                  cached = false;
                  revalidating = false;
                  error;
                  url;
                  id;
                })
              (fun exn ->
                let now = state.now () in
                let reason, retry_at =
                  match exn with
                  | Retry_after (status, until) ->
                      ( Printf.sprintf "Źródło zwróciło HTTP %d." status,
                        max (now +. 1.) until )
                  | Gateway_error status ->
                      ( Printf.sprintf "Źródło zwróciło HTTP %d." status,
                        now +. 30. )
                  | Source_error message -> (message, now +. 30.)
                  | Lwt_unix.Timeout ->
                      ("Upłynął czas na pobranie raportu.", now +. 30.)
                  | _ ->
                      ( "Nie udało się przetworzyć odpowiedzi źródła.",
                        now +. 30. )
                in
                prerr_endline
                  ("Source fetch failed: " ^ url ^ " " ^ Printexc.to_string exn);
                state.failures <-
                  List.take 256 ((path, (retry_at, reason)) :: state.failures);
                Lwt.return (fallback reason))
          in
          let stale =
            Option.map (fun old -> { old with revalidating = true }) previous
          in
          let flight = { result; stale } in
          Hashtbl.add state.flights path flight;
          Lwt.on_termination result (fun () ->
              Hashtbl.remove state.flights path);
          serve_flight flight)

let get_with ~directory ~fetch ~date ~id ~url =
  get_using (refresh_state ()) ~directory ~fetch ~date ~id ~url

let default_state =
  refresh_state
    ~allow_chart:(Sys.getenv_opt "ENERGY_CHARTS_FALLBACK" = Some "1")
    ()

let get = get_using default_state ~directory ~fetch:request

let retry_reports_from ?(now = Unix.gettimeofday ()) failures =
  let active = Hashtbl.create 16 in
  List.iter
    (fun (path, (until, reason)) ->
      match Archive.identity_of_path path with
      | Some identity when until > now -> (
          match Hashtbl.find_opt active identity.feed with
          | Some (current, _) when current >= until -> ()
          | _ -> Hashtbl.replace active identity.feed (until, reason))
      | _ -> ())
    failures;
  Hashtbl.fold
    (fun feed (until, reason) retries -> (feed, until, reason) :: retries)
    active []

let retry_reports () = retry_reports_from default_state.failures

let monitor_json () =
  let now = Unix.gettimeofday () in
  let retries = retry_reports () in
  Lwt_preemptive.detach
    (fun () ->
      archive_report ~allow_chart:default_state.allow_chart ~directory ~now
        ~retries ())
    ()

let source_json resource =
  match Archive.source_attribution_json ~endpoint:resource.url resource.id with
  | `Assoc fields ->
      `Assoc
        (fields
        @ [
            ("fetchedAt", Normalize.json_time resource.fetched_at);
            ( "providerGeneratedAt",
              if resource.id = "generation" then
                match resource.payload with
                | `List (meta :: _) -> `String (Power_chart.generated_at meta)
                | _ ->
                    Normalize.publication_time "generated_at" resource.payload
              else `Null );
            ("cached", `Bool resource.cached);
            ("revalidating", `Bool resource.revalidating);
            ( "error",
              match resource.error with
              | Some value -> `String value
              | None -> `Null );
          ])
  | other -> other

(* Keep the public four-source schema. Fuel and demand have distinct
   fetch clocks and independent failure and retry handling. *)
let day_sources resources =
  let find id = List.find (fun r -> r.id = id) resources in
  List.filter_map
    (fun r ->
      match r.id with
      | "system" -> None
      | "fuel" ->
          let system = find "system" in
          let combined =
            {
              r with
              revalidating = r.revalidating || system.revalidating;
              error =
                (match r.error with Some _ -> r.error | None -> system.error);
            }
          in
          let fields =
            match source_json combined with
            | `Assoc fields -> List.remove_assoc "id" fields
            | _ -> assert false
          in
          Some
            (`Assoc
               ([
                  ("id", `String "generation");
                  ( "fuelError",
                    Option.fold ~none:`Null ~some:(fun s -> `String s) r.error
                  );
                  ("fuelRevalidating", `Bool r.revalidating);
                  ("demandRevalidating", `Bool system.revalidating);
                  ("demandCached", `Bool system.cached);
                  ("demandEndpoint", `String system.url);
                  ("demandFetchedAt", Normalize.json_time system.fetched_at);
                  ( "demandError",
                    Option.fold ~none:`Null
                      ~some:(fun s -> `String s)
                      system.error );
                ]
               @ fields))
      | _ -> Some (source_json r))
    resources

let day_response date resources =
  let payload id =
    match List.find_opt (fun r -> r.id = id) resources with
    | Some r -> r.payload
    | None -> `Null
  in
  let power =
    if List.exists (fun r -> r.id = "fuel") resources then
      Pse_power.normalize ~date
        (`Assoc [ ("fuel", payload "fuel"); ("system", payload "system") ])
    else
      match payload "generation" with
      | `Null -> `Null
      | p -> Power_chart.normalize ~date p
  in
  let points =
    Normalize.day ~date ~power ~flows:(payload "flows")
      ~prices:(payload "prices") ~guidance:(payload "guidance")
  in
  let generated_at =
    match List.filter_map (fun resource -> resource.fetched_at) resources with
    | [] -> Unix.gettimeofday ()
    | time :: times -> List.fold_left max time times
  in
  `Assoc
    [
      ("schemaVersion", `Int 1);
      ("date", `String date);
      ("timezone", `String "Europe/Warsaw");
      ("generatedAt", `String (Time.iso generated_at));
      ("sources", `List (day_sources resources));
      ("points", `List points);
    ]

let day_requests date =
  List.map (fun id -> (id, Archive.endpoint ~date id)) Archive.feeds

let stable_until ?(retry = fun _ -> None) ~date ~now resources =
  let ttl = cache_ttl ~date ~now in
  List.fold_left
    (fun expiry resource ->
      match
        ( expiry,
          resource.cached,
          resource.revalidating,
          resource.error,
          resource.fetched_at )
      with
      | Some limit, true, false, None, Some time ->
          Some (min limit (time +. ttl))
      | Some limit, false, false, Some reason, None -> (
          match retry (cache_path ~directory ~date resource.id) with
          | Some (until, error) when reason = error && until > now ->
              Some (min limit until)
          | _ -> None)
      | _ -> None)
    (* With no successful fetch, generatedAt is the response time. *)
    (if List.exists (fun r -> Option.is_some r.fetched_at) resources then
       Some infinity
     else None)
    resources

let assembled_days = Day_cache.create ~capacity:16

let load_day date =
  let requests = day_requests date in
  let paths =
    List.map (fun (id, _) -> cache_path ~directory ~date id) requests
  in
  let retry path = List.assoc_opt path default_state.failures in
  Day_cache.load ~retry assembled_days ~date ~paths ~now:Unix.gettimeofday
    ~assemble:(fun () ->
      Lwt_list.map_p (fun (id, url) -> get ~date ~id ~url) requests
      >|= fun resources ->
      ( Yojson.Safe.to_string (day_response date resources),
        stable_until ~retry ~date ~now:(Unix.gettimeofday ()) resources ))
