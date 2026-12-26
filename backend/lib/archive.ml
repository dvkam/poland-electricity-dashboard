type identity = { feed : string; date : string; active : bool }

type 'a snapshot = {
  path : string;
  identity : identity;
  fetched_at : float;
  payload : 'a;
  bytes : int;
  digest : string;
  source : Yojson.Safe.t;
}

(* PSE fuel and load are independently published, retrieved and archived.
   Use the same setting when inspecting or restoring an experimental archive. *)
let pse_primary =
  match Sys.getenv_opt "GENERATION_SOURCE" with
  | Some "pse" -> true
  | None | Some "energy-charts" -> false
  | _ -> invalid_arg "GENERATION_SOURCE must be pse or energy-charts"

let feeds =
  (if pse_primary then [ "fuel"; "system" ] else [ "generation" ])
  @ [ "flows"; "prices"; "guidance" ]

let source_metadata = function
  | "fuel" ->
      ( "PSE · produkcja według paliw i zapotrzebowanie",
        "Wstępna suma według paliw obejmuje elektrownie szczytowo-pompowe oraz \
         odpady, jeśli raport je wykazuje. PSE nie wyróżnia tu baterii. \
         Zapotrzebowanie pochodzi z raportu his-wlk-cal.",
        "https://api.raporty.pse.pl/" )
  | "system" ->
      ( "PSE · zapotrzebowanie",
        "Zapotrzebowanie na moc w KSE według raportu his-wlk-cal.",
        "https://raporty.pse.pl/report/his-wlk-cal" )
  | "generation" ->
      ( "Energy-Charts · Fraunhofer ISE",
        "Publiczna produkcja netto i zapotrzebowanie według ENTSO-E. Magazyny \
         energii pokazujemy oddzielnie od źródeł odnawialnych.",
        "https://www.energy-charts.info/" )
  | "flows" ->
      ( "PSE · przepływy fizyczne",
        "Dla każdej granicy od mocy importowanej do Polski odejmujemy moc \
         eksportowaną. Wynik dodatni oznacza import netto, ujemny oznacza \
         eksport netto.",
        "https://raporty.pse.pl/report/przeplywy-mocy" )
  | "prices" ->
      ( "PSE · Rynkowa Cena Energii",
        "RCE w zł/MWh nie obejmuje dystrybucji, innych opłat ani podatków. \
         Umowa z ceną dynamiczną może opierać się na innym indeksie.",
        "https://raporty.pse.pl/report/rce-pln" )
  | _ ->
      ( "PSE · Energetyczny Kompas",
        "PSE podają zalecenia na każdą godzinę. Pokazujemy aktywną wersję \
         prognozy. Zalecenie nie gwarantuje oszczędności.",
        "https://www.energetycznykompas.pl/" )

let endpoint ~date feed =
  let pse report extra =
    "https://api.raporty.pse.pl/api/" ^ report ^ "?$filter="
    ^ Uri.pct_encode ("business_date eq '" ^ date ^ "'" ^ extra)
    ^
    if not pse_primary then "&$first=500"
    else
      (* 100 quarters x 15 fuels fit even on a 25-hour Warsaw day.
            Retain every field used for validation, grouping and provenance. *)
      let fields =
        match feed with
        | "fuel" -> "period_utc,alias_entsoe,value"
        | "system" -> "period_utc,demand"
        | "flows" -> "period_utc,section_code,value"
        | "prices" -> "period_utc,rce_pln"
        | _ -> "is_active,usage_fcst"
      in
      "&$first=1600&$select=business_date,dtime_utc,publication_ts_utc,"
      ^ fields
  in
  match feed with
  | "generation" ->
      "https://api.energy-charts.info/v2/public_power?country=pl&start=" ^ date
      ^ "&end=" ^ date
  | "fuel" -> pse "his-gen-pal-sire" ""
  | "system" -> pse "his-wlk-cal" ""
  | "flows" -> pse "przeplywy-mocy" ""
  | "prices" -> pse "rce-pln" ""
  | _ -> pse "pdgsz" " and is_active eq true"

let source_attribution_json ?(endpoint = "") feed =
  let name, note, home = source_metadata feed in
  let note =
    if
      feed = "generation"
      && String.starts_with ~prefix:Power_chart.base_url endpoint
    then
      "Dane z miesięcznego wykresu Energy-Charts dla Polski. W chwili \
       pobierania danych API nie odpowiadało. " ^ note
    else note
  in
  `Assoc
    [
      ("id", `String feed);
      ("name", `String name);
      ("url", `String home);
      ("endpoint", `String endpoint);
      ("note", `String note);
    ]

let find_sub text pattern =
  let length = String.length pattern in
  let last = String.length text - length in
  let rec loop index =
    if index > last then None
    else if String.sub text index length = pattern then Some index
    else loop (index + 1)
  in
  if last < 0 then None else loop 0

let identity_of_filename name =
  let suffix = ".json" in
  let suffix_length = String.length suffix in
  let parse_identity base active =
    let length = String.length base in
    if length < 11 || base.[length - 11] <> '-' then None
    else
      let date = String.sub base (length - 10) 10 in
      match Time.date_parts date with
      | None -> None
      | Some _ ->
          let prefix = String.sub base 0 (length - 11) in
          let feed =
            if prefix = "generation-v2" then "generation" else prefix
          in
          if List.mem feed feeds then Some { feed; date; active } else None
  in
  if
    String.length name < suffix_length
    || String.sub name (String.length name - suffix_length) suffix_length
       <> suffix
  then None
  else
    let stem = String.sub name 0 (String.length name - suffix_length) in
    match parse_identity stem true with
    | Some identity -> Some identity
    | None -> (
        (* Immutable snapshots append their unique retrieval suffix after the
           active cache's .json suffix. Ignore other names, including active
           .json.tmp replacement files. *)
        match find_sub stem ".json." with
        | None -> None
        | Some index -> parse_identity (String.sub stem 0 index) false)

let identity_of_path path = identity_of_filename (Filename.basename path)

let payload_digest payload =
  Digest.BLAKE256.(to_hex (string (Yojson.Safe.to_string payload)))

let precise_iso ?(truncate = false) seconds =
  (* Current indexes round binary floats to the nearest microsecond.
     Truncation is only for matching an existing legacy index. *)
  let instant =
    if truncate then Ptime.of_float_s seconds
    else
      Option.bind (Ptime.Span.of_float_s seconds) (fun span ->
          Ptime.of_span (Ptime.Span.round ~frac_s:6 span))
  in
  match instant with
  | Some time -> Ptime.to_rfc3339 ~frac_s:6 ~tz_offset_s:0 time
  | None -> invalid_arg "Invalid timestamp"

(* Serve and inspect exactly the same editions. Only pre-versioned envelopes
   may omit the digest. A raw provider backup has neither envelope marker. *)
let read_file path =
  try
    let stat = Unix.stat path in
    if stat.st_kind <> Unix.S_REG then None
    else
      let envelope = Yojson.Safe.from_file path in
      let fields = match envelope with `Assoc fields -> fields | _ -> [] in
      let field key = List.assoc_opt key fields in
      (match field "schemaVersion" with
      | None | Some (`Int 2) -> ()
      | _ -> failwith "Unsupported cache envelope");
      let payload, fetched_at =
        match
          ( field "payload",
            Normalize.number (Normalize.field "fetchedAt" envelope) )
        with
        | Some payload, Some fetched -> (payload, fetched)
        | None, None
          when List.for_all
                 (fun key -> field key = None)
                 [
                   "schemaVersion"; "fetchedAt"; "retrievedAt"; "payloadDigest";
                 ]
               && List.exists
                    (fun key ->
                      match field key with Some (`List _) -> true | _ -> false)
                    [ "data"; "value" ] ->
            (envelope, stat.st_mtime)
        | _ -> failwith "Malformed cache envelope"
      in
      let digest = payload_digest payload in
      let valid_digest =
        match field "payloadDigest" with
        | None -> field "schemaVersion" = None
        | Some recorded -> recorded = `String digest
      in
      let valid_time =
        if Option.is_none (Ptime.of_float_s fetched_at) then false
        else
          match field "retrievedAt" with
          | None -> field "schemaVersion" = None
          | Some (`String value) ->
              Option.map Float.floor (Time.parse_utc value)
              = Some (Float.floor fetched_at)
          | _ -> false
      in
      if not (valid_digest && valid_time) then None
      else
        Some
          ( payload,
            fetched_at,
            digest,
            Normalize.field "source" envelope,
            stat.st_size )
  with Sys_error _ | Unix.Unix_error _ | Yojson.Json_error _ | Failure _ ->
    None

let snapshot_for_path identity path =
  Option.map
    (fun (payload, fetched_at, digest, source, bytes) ->
      (* Infer provenance before compaction discards the raw payload. *)
      let source =
        if identity.feed = "generation" && Power_chart.is_chart payload then
          match Normalize.string (Normalize.field "endpoint" source) with
          | Some url when url <> "" -> source
          | _ ->
              source_attribution_json
                ~endpoint:(Power_chart.endpoint identity.date)
                identity.feed
        else source
      in
      { path; identity; fetched_at; payload; bytes; digest; source })
    (read_file path)

let read_snapshot path =
  Option.bind (identity_of_path path) (fun identity ->
      snapshot_for_path identity path)

(* Inspect a single file at a time. Production consumers keep only the
   metadata needed by their operation, not a directory of parsed JSON. *)
let fold_snapshots ?date visit initial directory =
  Array.fold_left
    (fun acc name ->
      match identity_of_filename name with
      | Some identity
        when Option.fold ~none:true ~some:(( = ) identity.date) date -> (
          match snapshot_for_path identity (Filename.concat directory name) with
          | Some snapshot -> visit acc snapshot
          | None -> acc)
      | _ -> acc)
    initial (Sys.readdir directory)

let scan directory =
  fold_snapshots (fun snapshots snapshot -> snapshot :: snapshots) [] directory

let snapshots_for feed snapshots =
  List.filter (fun snapshot -> snapshot.identity.feed = feed) snapshots

let archived snapshots =
  List.filter (fun snapshot -> not snapshot.identity.active) snapshots

let sum_bytes snapshots =
  List.fold_left (fun total snapshot -> total + snapshot.bytes) 0 snapshots

let digest_groups snapshots =
  let groups = Hashtbl.create 64 in
  List.iter
    (fun snapshot ->
      let key =
        (snapshot.identity.feed, snapshot.identity.date, snapshot.digest)
      in
      let existing = Option.value ~default:[] (Hashtbl.find_opt groups key) in
      Hashtbl.replace groups key (snapshot :: existing))
    snapshots;
  Hashtbl.fold (fun _ group acc -> group :: acc) groups []

let newest snapshots =
  match snapshots with
  | [] -> invalid_arg "newest: empty snapshot list"
  | first :: rest ->
      List.fold_left
        (fun best snapshot ->
          if snapshot.fetched_at >= best.fetched_at then snapshot else best)
        first rest

let disk_stats snapshots =
  let archive = archived snapshots in
  let active =
    List.filter (fun snapshot -> snapshot.identity.active) snapshots
  in
  let groups = digest_groups archive in
  let distinct = List.length groups in
  let duplicate_payloads = max 0 (List.length archive - distinct) in
  let duplicate_bytes =
    List.fold_left
      (fun total group ->
        let retained = newest group in
        total + sum_bytes group - retained.bytes)
      0 groups
  in
  ( archive,
    active,
    `Assoc
      [
        ("cacheBytes", `Int (sum_bytes active));
        ("archiveBytes", `Int (sum_bytes archive));
        ("totalBytes", `Int (sum_bytes snapshots));
        ("activeFiles", `Int (List.length active));
        ("snapshotCount", `Int (List.length archive));
        ("distinctPayloadEditions", `Int distinct);
        ("duplicatePayloads", `Int duplicate_payloads);
        ("duplicateBytes", `Int duplicate_bytes);
      ] )

let growth_json archive now =
  let since seconds =
    sum_bytes
      (List.filter
         (fun snapshot -> snapshot.fetched_at >= now -. seconds)
         archive)
  in
  `Assoc
    [
      ("last24HoursBytes", `Int (since 86400.));
      ("last7DaysBytes", `Int (since (7. *. 86400.)));
    ]

let latest_fetched = function
  | [] -> None
  | snapshots -> Some (newest snapshots).fetched_at

let row_count feed payload =
  match feed with
  | "generation" -> (
      match payload with
      | `List (first :: _) ->
          List.length (Normalize.list (Normalize.field "xAxisValues" first))
      | _ -> List.length (Normalize.list (Normalize.field "data" payload)))
  | _ -> List.length (Normalize.list (Normalize.field "value" payload))

let generation_intervals date payload =
  try
    let payload = Power_chart.day ~date payload in
    let normalized = Normalize.public_power_v2 ~date payload in
    if Normalize.field "completeInventory" normalized <> `Bool true then []
    else
      let duration =
        match
          Normalize.number (Normalize.field "interval_minutes" normalized)
        with
        | Some 60. -> 3600.
        | _ -> 900.
      in
      let valid_times =
        Normalize.list (Normalize.field "unix_seconds" normalized)
        |> List.filter_map Normalize.number
      in
      Normalize.list (Normalize.field "data" payload)
      |> List.filter_map (fun row ->
          match Normalize.timestamp "timestamp" row with
          | Some start
            when List.mem start valid_times
                 &&
                 match Normalize.field "values" row with
                 | `Assoc fields ->
                     fields <> []
                     && List.for_all
                          (fun (_, value) ->
                            Option.is_some (Normalize.number value))
                          fields
                 | _ -> false ->
              Some (start, start +. duration)
          | _ -> None)
  with Invalid_argument _ -> []

let publication_delay_samples feed ~date ~fetched_at payload =
  let positive_minutes seconds = max 0. (seconds /. 60.) in
  match feed with
  | "generation" -> (
      (* Provider responses may already include empty intervals through
         midnight. Only a completed reading can establish availability. *)
      let latest =
        generation_intervals date payload
        |> List.fold_left
             (fun latest (_, finish) ->
               if finish > fetched_at then latest
               else Some (max finish (Option.value ~default:finish latest)))
             None
      in
      match latest with
      | Some finish when fetched_at -. finish <= 86400. ->
          [ positive_minutes (fetched_at -. finish) ]
      | _ -> [])
  | "fuel" | "system" -> (
      (* PSE republishes the whole day. Compare the latest measured quarter
         with its publication time, independent of when we downloaded it. *)
      let latest =
        Hashtbl.fold
          (fun start published latest ->
            match latest with
            | Some (t, _) when t >= start -> latest
            | _ -> Some (start, published))
          (Pse_power.editions ~date ~id:feed payload)
          None
      in
      match latest with
      | None -> []
      | Some (start, published) ->
          let delay = Ptime.to_float_s published -. (start +. 900.) in
          if delay >= 0. && delay <= 86400. then [ positive_minutes delay ]
          else [])
  | "guidance" ->
      Normalize.list (Normalize.field "value" payload)
      |> List.filter_map (fun row ->
          match
            ( Normalize.timestamp "dtime_utc" row,
              Normalize.publication_instant row )
          with
          | Some start, Some published ->
              Some
                (positive_minutes
                   (Ptime.to_float_s published -. start -. 3600.))
          | _ -> None)
  | _ ->
      Normalize.list (Normalize.field "value" payload)
      |> List.filter_map (fun row ->
          match
            ( Normalize.timestamp "dtime_utc" row,
              Normalize.publication_instant row )
          with
          | Some finish, Some published ->
              Some (positive_minutes (Ptime.to_float_s published -. finish))
          | _ -> None)

let percentile fraction values =
  match List.sort Float.compare values with
  | [] -> None
  | sorted ->
      let index =
        int_of_float (fraction *. float_of_int (List.length sorted - 1))
      in
      Some (List.nth sorted index)

let round_tenth value =
  let scaled =
    if value >= 0. then (value *. 10.) +. 0.5 else (value *. 10.) -. 0.5
  in
  Float.of_int (int_of_float scaled) /. 10.

let delay_stats_json samples =
  let optional_json = function
    | Some value -> `Float (round_tenth value)
    | None -> `Null
  in
  `Assoc
    [
      ("editionCount", `Int (List.length samples));
      ("p50", optional_json (percentile 0.5 samples));
      ("p95", optional_json (percentile 0.95 samples));
      ( "max",
        optional_json
          (match samples with
          | [] -> None
          | first :: rest -> Some (List.fold_left max first rest)) );
    ]

let latest_revised_rows rows key =
  let index = Hashtbl.create 128 in
  List.iter
    (fun row ->
      match
        (Normalize.timestamp "dtime_utc" row, Normalize.publication_instant row)
      with
      | Some time, Some publication -> (
          match key time row with
          | None -> ()
          | Some key -> (
              match Hashtbl.find_opt index key with
              | Some (previous, _) when Ptime.compare publication previous <= 0
                ->
                  ()
              | _ -> Hashtbl.replace index key (publication, row)))
      | _ -> ())
    rows;
  Hashtbl.fold (fun _ (_, row) acc -> row :: acc) index []

let pse_intervals feed payload =
  let rows = Normalize.list (Normalize.field "value" payload) in
  match feed with
  | "prices" ->
      latest_revised_rows rows (fun time _ -> Some time)
      |> List.filter_map (fun row ->
          match
            ( Normalize.timestamp "dtime_utc" row,
              Normalize.number (Normalize.field "rce_pln" row) )
          with
          | Some finish, Some _ -> Some (finish -. 900., finish)
          | _ -> None)
  | "guidance" ->
      latest_revised_rows rows (fun time _ -> Some time)
      |> List.filter_map (fun row ->
          match
            ( Normalize.timestamp "dtime_utc" row,
              Normalize.number (Normalize.field "usage_fcst" row),
              Normalize.field "is_active" row )
          with
          | Some start, Some _, `Bool true -> Some (start, start +. 3600.)
          | _ -> None)
  | "flows" ->
      let rows =
        latest_revised_rows rows (fun time row ->
            Option.map
              (fun section -> (time, section))
              (Normalize.string (Normalize.field "section_code" row)))
      in
      let sections = Hashtbl.create 128 in
      List.iter
        (fun row ->
          match
            ( Normalize.timestamp "dtime_utc" row,
              Normalize.string (Normalize.field "section_code" row),
              Normalize.number (Normalize.field "value" row) )
          with
          | Some finish, Some section, Some _
            when List.exists
                   (fun border ->
                     section = border ^ "-PL" || section = "PL-" ^ border)
                   Normalize.border_codes ->
              let existing =
                Option.value ~default:[] (Hashtbl.find_opt sections finish)
              in
              Hashtbl.replace sections finish (section :: existing)
          | _ -> ())
        rows;
      Hashtbl.fold
        (fun finish values acc ->
          let unique = List.sort_uniq String.compare values in
          if List.length unique = List.length Normalize.border_codes * 2 then
            (finish -. 900., finish) :: acc
          else acc)
        sections []
  | _ -> []

let intervals feed date payload =
  match feed with
  | "generation" -> generation_intervals date payload
  | "fuel" | "system" ->
      Pse_power.editions ~date ~id:feed payload
      |> Hashtbl.to_seq_keys
      |> Seq.map (fun t -> (t, t +. 900.))
      |> List.of_seq
  | _ -> pse_intervals feed payload

let latest_complete_interval snapshot previous =
  let { feed; date; _ } = snapshot.identity in
  intervals feed date snapshot.payload
  |> List.fold_left
       (fun best (start, finish) ->
         match best with
         | Some (_, _, current) when current >= finish -> best
         | _ -> Some (date, start, finish))
       previous

let interval_json = function
  | None -> `Null
  | Some (date, start, finish) ->
      `Assoc
        [
          ("date", `String date);
          ("start", `String (Time.iso start));
          ("end", `String (Time.iso finish));
        ]

let base_warning_minutes = function
  | "generation" -> 180.
  | "flows" -> 45.
  | "prices" -> 1440.
  | _ -> 90.

let freshness_thresholds feed samples =
  let base = base_warning_minutes feed in
  let warning =
    match (percentile 0.95 samples, List.length samples >= 8) with
    | Some p95, true -> max base (p95 *. 2.)
    | _ -> base
  in
  (warning, warning *. 2.)

let source_snapshot_json snapshot =
  let feed = snapshot.identity.feed in
  let endpoint = endpoint ~date:snapshot.identity.date feed in
  match snapshot.source with
  | `Assoc fields as source -> (
      match Normalize.string (Normalize.field "endpoint" source) with
      | Some value when value <> "" -> source
      | _ ->
          `Assoc
            (("endpoint", `String endpoint)
            :: List.remove_assoc "endpoint" fields))
  | _ -> source_attribution_json ~endpoint feed

(* A missing index is normal on first use. Never reinterpret an unreadable
   or partially damaged index as empty: it may be the only remaining copy
   of earlier retrieval times and attribution. *)
let invalid_index () = failwith "Invalid archive-retention-index.json"

let indexed_retrievals edition =
  let read_group entry =
    match
      (Normalize.field "source" entry, Normalize.field "retrievalTimes" entry)
    with
    | (`Assoc _ as source), `List (_ :: _ as times) ->
        List.map
          (function
            | `String time when Option.is_some (Time.parse_time time) ->
                (time, source)
            | _ -> invalid_index ())
          times
    | _ -> invalid_index ()
  in
  let summary = read_group edition in
  if Normalize.field "retrievalCount" edition <> `Int (List.length summary) then
    invalid_index ();
  match Normalize.field "sourceHistory" edition with
  | `Null -> summary
  | `List groups ->
      let entries = List.concat_map read_group groups in
      if
        List.sort_uniq String.compare (List.map fst entries)
        <> List.map fst summary
      then invalid_index ();
      entries
  | _ -> invalid_index ()

let existing_indexed_entries directory =
  let path = Filename.concat directory "archive-retention-index.json" in
  let indexed = Hashtbl.create 128 in
  let exists =
    try
      ignore (Unix.lstat path);
      true
    with Unix.Unix_error (Unix.ENOENT, _, _) -> false
  in
  if exists then begin
    let index = Yojson.Safe.from_file path in
    let entries =
      match
        (Normalize.field "schemaVersion" index, Normalize.field "editions" index)
      with
      | `Int 1, `List entries -> entries
      | _ -> invalid_index ()
    in
    List.iter
      (fun edition ->
        match
          ( Normalize.field "feed" edition,
            Normalize.field "date" edition,
            Normalize.field "payloadDigest" edition )
        with
        | `String feed, `String date, `String digest
          when List.mem feed feeds
               && Option.is_some (Time.date_parts date)
               && String.length digest = 64 ->
            let key = (feed, date, digest) in
            if Hashtbl.mem indexed key then invalid_index ();
            Hashtbl.add indexed key (edition, indexed_retrievals edition)
        | _ -> invalid_index ())
      entries
  end;
  indexed

let retrieval_times_json times =
  `List (List.map (fun time -> `String time) times)

let source_history retrievals =
  let groups = Hashtbl.create 2 in
  List.iter
    (fun (time, source) ->
      let times = Option.value ~default:[] (Hashtbl.find_opt groups source) in
      Hashtbl.replace groups source (time :: times))
    retrievals;
  if Hashtbl.length groups = 1 then []
  else
    let history =
      Hashtbl.fold
        (fun source times entries ->
          `Assoc
            [
              ("source", source);
              ( "retrievalTimes",
                retrieval_times_json (List.sort_uniq String.compare times) );
            ]
          :: entries)
        groups []
    in
    [ ("sourceHistory", `List history) ]

let monitor_json ~is_valid ~directory ~now ?(retries = []) () =
  let indexed_entries = existing_indexed_entries directory in
  let latest = Hashtbl.create 4 in
  let delays = Hashtbl.create 128 in
  let observe_valid snapshot =
    let { feed; date; active } = snapshot.identity in
    if active then begin
      let previous = Hashtbl.find_opt latest feed in
      Option.iter
        (Hashtbl.replace latest feed)
        (latest_complete_interval snapshot previous)
    end;
    (* PSE provides publication times. Only generation delay can change
       when the same edition is seen with an earlier retrieval timestamp. *)
    let key = (feed, date, snapshot.digest) in
    match Hashtbl.find_opt delays key with
    | Some (first, _) when feed <> "generation" || first <= snapshot.fetched_at
      ->
        ()
    | _ ->
        let fetched_at =
          match Hashtbl.find_opt indexed_entries key with
          | Some (_, entries) when feed = "generation" ->
              List.fold_left
                (fun first (time, _) ->
                  match Time.parse_utc time with
                  | Some value -> min first value
                  | None -> first)
                snapshot.fetched_at entries
          | _ -> snapshot.fetched_at
        in
        let sample =
          publication_delay_samples feed ~date ~fetched_at snapshot.payload
          |> percentile 0.95
        in
        Hashtbl.replace delays key (fetched_at, sample)
  in
  (* Keep readable but unusable files in disk totals only. Validation is
     identical for every copy of a given feed, date and digest. *)
  let validity = Hashtbl.create 128 in
  let observe summaries snapshot =
    let { feed; date; _ } = snapshot.identity in
    let key = (feed, date, snapshot.digest) in
    let valid =
      match Hashtbl.find_opt validity key with
      | Some valid -> valid
      | None ->
          let valid = is_valid ~date feed snapshot.payload in
          Hashtbl.add validity key valid;
          valid
    in
    if valid then observe_valid snapshot;
    { snapshot with payload = valid; source = `Null } :: summaries
  in
  let snapshots = fold_snapshots observe [] directory in
  let feed_json feed =
    let feed_snapshots = snapshots_for feed snapshots in
    let archive, active, disk = disk_stats feed_snapshots in
    let samples =
      Hashtbl.fold
        (fun (id, _, _) (_, sample) acc ->
          match sample with
          | Some value when id = feed -> value :: acc
          | _ -> acc)
        delays []
    in
    let warning, critical = freshness_thresholds feed samples in
    let latest_interval = Hashtbl.find_opt latest feed in
    let age_minutes =
      match latest_interval with
      | Some (_, _, finish) -> Some ((now -. finish) /. 60.)
      | None -> None
    in
    let freshness =
      match age_minutes with
      | None -> "critical"
      | Some age when age > critical -> "critical"
      | Some age when age > warning -> "warning"
      | Some _ -> "ok"
    in
    let retry = List.find_opt (fun (id, _, _) -> id = feed) retries in
    let retry_json =
      match retry with
      | Some (_, retry_after, reason) ->
          `Assoc
            [
              ("active", `Bool (retry_after > now));
              ("retryAfter", `String (Time.iso retry_after));
              ("reason", `String reason);
            ]
      | None ->
          `Assoc
            [
              ("active", `Bool false); ("retryAfter", `Null); ("reason", `Null);
            ]
    in
    let name, note, home = source_metadata feed in
    let disk_with_growth =
      match disk with
      | `Assoc fields ->
          `Assoc (fields @ [ ("growth", growth_json archive now) ])
      | other -> other
    in
    ( feed,
      `Assoc
        [
          ("id", `String feed);
          ("name", `String name);
          ("url", `String home);
          ("note", `String note);
          ( "lastSuccessfulFetch",
            Normalize.json_time
              (latest_fetched
                 (List.filter (fun snapshot -> snapshot.payload) feed_snapshots))
          );
          ("latestCompleteInterval", interval_json latest_interval);
          ( "freshness",
            `Assoc
              [
                ("status", `String freshness);
                ( "ageMinutes",
                  match age_minutes with
                  | Some age -> `Float (round_tenth age)
                  | None -> `Null );
              ] );
          ( "thresholds",
            `Assoc
              [
                ("warningAfterMinutes", `Float (round_tenth warning));
                ("criticalAfterMinutes", `Float (round_tenth critical));
                ( "basis",
                  `String
                    "max feed-specific floor, twice the observed p95 \
                     publication delay once eight distinct payload editions \
                     exist" );
              ] );
          ("observedPublicationDelayMinutes", delay_stats_json samples);
          ("retry", retry_json);
          ("disk", disk_with_growth);
          ( "retention",
            `Assoc
              [
                ( "policy",
                  `String
                    "retain every distinct payload edition; compact exact \
                     duplicate payloads after indexing every retrieval time" );
                ("activeFiles", `Int (List.length active));
              ] );
        ] )
  in
  let reports = List.map feed_json feeds in
  let alerts =
    List.filter_map
      (fun (feed, json) ->
        let freshness =
          match
            Normalize.string
              (Normalize.field "status" (Normalize.field "freshness" json))
          with
          | Some status -> status
          | None -> "ok"
        in
        let retry_active =
          Normalize.field "active" (Normalize.field "retry" json) = `Bool true
        in
        if freshness = "critical" then
          Some
            (`Assoc
               [
                 ("feed", `String feed);
                 ("severity", `String "critical");
                 ( "message",
                   `String
                     "Najnowszy kompletny odczyt źródła przekroczył próg \
                      krytyczny." );
               ])
        else if freshness = "warning" || retry_active then
          Some
            (`Assoc
               [
                 ("feed", `String feed);
                 ("severity", `String "warning");
                 ( "message",
                   `String
                     (if retry_active then
                        "Ponawianie pobrania źródła jest aktywne."
                      else
                        "Najnowszy kompletny odczyt źródła przekroczył próg \
                         ostrzegawczy.") );
               ])
        else None)
      reports
  in
  let status =
    if
      List.exists
        (fun alert -> Normalize.field "severity" alert = `String "critical")
        alerts
    then "critical"
    else if alerts <> [] then "warning"
    else "ok"
  in
  `Assoc
    [
      ("generatedAt", `String (Time.iso now));
      ("dataDirectory", `String directory);
      ("status", `String status);
      ("feeds", `List (List.map snd reports));
      ("alerts", `List alerts);
      ( "retentionPolicy",
        `String
          "Retain every distinct payload edition. Exact duplicate payloads may \
           be compacted only after every retrieval time and source attribution \
           is written to archive-retention-index.json." );
    ]

let copy_file source target =
  let ic = open_in_bin source in
  Fun.protect
    ~finally:(fun () -> close_in_noerr ic)
    (fun () ->
      let oc = open_out_bin target in
      Fun.protect
        ~finally:(fun () -> close_out_noerr oc)
        (fun () ->
          let buffer = Bytes.create 65536 in
          let rec copy () =
            match input ic buffer 0 (Bytes.length buffer) with
            | 0 -> ()
            | length ->
                output oc buffer 0 length;
                copy ()
          in
          copy ()))

let cache_filename feed date =
  (if feed = "generation" then "generation-v2" else feed) ^ "-" ^ date ^ ".json"

let restore_day ~is_valid ~source_directory ~target_directory ~date =
  if Time.date_parts date = None then invalid_arg "Invalid restore date";
  if Sys.file_exists target_directory then
    if
      (not (Sys.is_directory target_directory))
      || Sys.readdir target_directory <> [||]
    then invalid_arg "Restore target must be an empty directory"
    else ()
  else Unix.mkdir target_directory 0o750;
  let select selected snapshot =
    let { feed; active; _ } = snapshot.identity in
    match List.assoc_opt feed selected with
    | Some current
      when (current.identity.active && not active)
           || current.identity.active = active
              && current.fetched_at >= snapshot.fetched_at ->
        selected
    | _ when is_valid ~date feed snapshot.payload ->
        (feed, snapshot) :: List.remove_assoc feed selected
    | _ -> selected
  in
  let candidates = fold_snapshots ~date select [] source_directory in
  let selected =
    List.map
      (fun feed ->
        match List.assoc_opt feed candidates with
        | Some snapshot -> (feed, snapshot)
        | None -> failwith ("No archived snapshot for " ^ feed ^ " on " ^ date))
      feeds
  in
  let reports =
    List.map
      (fun (feed, snapshot) ->
        let target =
          Filename.concat target_directory (cache_filename feed date)
        in
        copy_file snapshot.path target;
        (* Raw files rely on mtime. Passing two zeroes would set both times
           to now, so use the actual access time even for epoch retrievals. *)
        Unix.utimes target (Unix.gettimeofday ()) snapshot.fetched_at;
        let restored =
          match read_snapshot target with
          | Some value -> value
          | None -> failwith ("Could not read restored snapshot " ^ target)
        in
        let source_rows = row_count feed snapshot.payload in
        let restored_rows = row_count feed restored.payload in
        let retrieved_at = Time.iso snapshot.fetched_at in
        let same_time = Time.iso restored.fetched_at = retrieved_at in
        let verified =
          same_time
          && restored.digest = snapshot.digest
          && restored_rows = source_rows
        in
        `Assoc
          [
            ("id", `String feed);
            ("restoredFrom", `String (Filename.basename snapshot.path));
            ("retrievedAt", `String retrieved_at);
            ("payloadDigest", `String snapshot.digest);
            ("rows", `Int source_rows);
            ("restoredRows", `Int restored_rows);
            ("bytes", `Int snapshot.bytes);
            ("verified", `Bool verified);
            ("source", source_snapshot_json snapshot);
            ( "comparison",
              `Assoc
                [
                  ( "rawPayloadDigestMatches",
                    `Bool (restored.digest = snapshot.digest) );
                  ("rawRowCountMatches", `Bool (restored_rows = source_rows));
                  ("retrievedAtMatches", `Bool same_time);
                ] );
          ])
      selected
  in
  let verified =
    List.for_all
      (fun report -> Normalize.field "verified" report = `Bool true)
      reports
  in
  `Assoc
    [
      ("date", `String date);
      ("feeds", `List reports);
      ("verified", `Bool verified);
      ("storageBytes", `Int (sum_bytes (scan target_directory)));
      ("restoredFiles", `Int (List.length reports));
    ]

let compact ~directory =
  let indexed_entries = existing_indexed_entries directory in
  let groups = Hashtbl.create 128 in
  fold_snapshots
    (fun () snapshot ->
      if not snapshot.identity.active then begin
        let key =
          (snapshot.identity.feed, snapshot.identity.date, snapshot.digest)
        in
        let existing = Option.value ~default:[] (Hashtbl.find_opt groups key) in
        Hashtbl.replace groups key ({ snapshot with payload = () } :: existing)
      end)
    () directory;
  let merged_keys = Hashtbl.create 128 in
  let entries = ref [] in
  let reclaimed = ref 0 in
  let duplicates = ref 0 in
  let to_remove = ref [] in
  Hashtbl.iter
    (fun (feed, date, digest) group ->
      let sorted =
        List.sort (fun a b -> Float.compare a.fetched_at b.fetched_at) group
      in
      (* Keep the newest retrieval of an exact duplicate edition so recovery
         follows the latest provider state, including a revert to an earlier
         payload. The index records every earlier retrieval time. *)
      let retained = List.hd (List.rev sorted) in
      let key = (feed, date, digest) in
      Hashtbl.replace merged_keys key true;
      let indexed_path, previous =
        match Hashtbl.find_opt indexed_entries key with
        | Some (edition, entries) ->
            (Normalize.string (Normalize.field "retainedPath" edition), entries)
        | None -> (None, [])
      in
      let retrievals =
        List.filter_map
          (fun snapshot ->
            let time = precise_iso snapshot.fetched_at in
            let source = source_snapshot_json snapshot in
            if Some (Filename.basename snapshot.path) <> indexed_path then
              Some (time, source)
            else begin
              (* A filename alone cannot establish that the recorded time
                 and source survived the previous compaction. *)
              let legacy = precise_iso ~truncate:true snapshot.fetched_at in
              let matches (recorded, attribution) =
                (recorded = time || recorded = legacy)
                && Yojson.Safe.equal attribution source
              in
              if not (List.exists matches previous) then invalid_index ();
              None
            end)
          sorted
        @ previous
      in
      (* All recorded times use fixed six-digit UTC timestamps. *)
      let times = List.sort_uniq String.compare (List.map fst retrievals) in
      List.iter
        (fun snapshot ->
          if snapshot.path <> retained.path then begin
            incr duplicates;
            reclaimed := !reclaimed + snapshot.bytes;
            to_remove := snapshot :: !to_remove
          end)
        sorted;
      entries :=
        `Assoc
          ([
             ("feed", `String feed);
             ("date", `String date);
             ("payloadDigest", `String digest);
             ("retainedPath", `String (Filename.basename retained.path));
             ("retrievalCount", `Int (List.length times));
             ("retrievalTimes", retrieval_times_json times);
             ("firstRetrievedAt", `String (List.hd times));
             ("lastRetrievedAt", `String (List.hd (List.rev times)));
             ("source", source_snapshot_json retained);
           ]
          @ source_history retrievals)
        :: !entries)
    groups;
  Hashtbl.iter
    (fun key (edition, _) ->
      if not (Hashtbl.mem merged_keys key) then entries := edition :: !entries)
    indexed_entries;
  let index =
    `Assoc
      [
        ("schemaVersion", `Int 1);
        ("generatedAt", `String (Time.iso (Unix.gettimeofday ())));
        ( "policy",
          `String
            "Every distinct payload edition is retained. Exact duplicate \
             payload files are removed after this index records every \
             retrieval time and source attribution." );
        ("editions", `List (List.rev !entries));
      ]
  in
  let index_path = Filename.concat directory "archive-retention-index.json" in
  let temporary = index_path ^ ".tmp" in
  Yojson.Safe.to_file temporary index;
  Unix.rename temporary index_path;
  List.iter (fun snapshot -> Sys.remove snapshot.path) !to_remove;
  `Assoc
    [
      ("duplicateFilesRemoved", `Int !duplicates);
      ("bytesReclaimed", `Int !reclaimed);
      ("editionsRetained", `Int (Hashtbl.length groups));
      ("indexPath", `String index_path);
    ]
