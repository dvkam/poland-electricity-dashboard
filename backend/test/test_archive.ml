open Grid

let check name condition = if not condition then failwith name

let rec remove_tree path =
  if Sys.file_exists path then
    if Sys.is_directory path then begin
      Array.iter
        (fun name -> remove_tree (Filename.concat path name))
        (Sys.readdir path);
      Unix.rmdir path
    end
    else Sys.remove path

let with_directory test =
  let directory = Filename.temp_file "archive-test" "" in
  Sys.remove directory;
  Unix.mkdir directory 0o700;
  Fun.protect
    ~finally:(fun () -> remove_tree directory)
    (fun () -> test directory)

let cache_path directory feed date =
  Filename.concat directory
    ((if feed = "generation" then "generation-v2" else feed)
    ^ "-" ^ date ^ ".json")

let price_row value publication =
  `Assoc
    [
      ("business_date", `String "2026-10-25");
      ("dtime_utc", `String "2026-10-25 19:15");
      ("period_utc", `String "19:00 - 19:15");
      ("rce_pln", value);
      ("publication_ts_utc", `String publication);
    ]

let price_payload ?(publication = "2026-10-24 12:09:21.062") value =
  `Assoc [ ("value", `List [ price_row (`Float value) publication ]) ]

let price_payload_with_value value_json =
  `Assoc [ ("value", `List [ price_row value_json "2026-10-24 12:09:21.062" ]) ]

let generation_payload ?(null_measurement = false) date =
  let first, _ = Option.get (Time.bounds date) in
  let value id =
    if null_measurement && id = "solar" then `Null else `Float 1.
  in
  `Assoc
    [
      ("country", `String "pl");
      ("endpoint", `String "public_power");
      ("schema_version", `String "2.0");
      ("unit", `String "MW");
      ("interval_minutes", `Int 15);
      ("resolution", `String "PT15M");
      ( "series",
        `List
          (List.map
             (fun (id, _) ->
               `Assoc [ ("id", `String id); ("unit", `String "MW") ])
             Normalize.production_ids) );
      ( "data",
        `List
          [
            `Assoc
              [
                ("timestamp", `String (Time.iso first));
                ( "values",
                  `Assoc
                    (List.map
                       (fun (id, _) -> (id, value id))
                       Normalize.production_ids) );
              ];
          ] );
    ]

let flow_payload ?(null_value = false) date =
  let row section =
    `Assoc
      [
        ("business_date", `String date);
        ("dtime_utc", `String "2026-10-25 19:15");
        ("period_utc", `String "19:00 - 19:15");
        ("section_code", `String section);
        ( "value",
          if null_value && section = "DE-PL" then `Null
          else if String.starts_with ~prefix:"PL-" section then `Float (-1.)
          else `Float 1. );
        ("publication_ts_utc", `String "2026-10-25 19:20:00");
      ]
  in
  `Assoc
    [
      ( "value",
        `List
          (List.concat_map
             (fun border -> [ row (border ^ "-PL"); row ("PL-" ^ border) ])
             Normalize.border_codes) );
    ]

let guidance_payload ?(null_value = false) date =
  `Assoc
    [
      ( "value",
        `List
          [
            `Assoc
              [
                ("business_date", `String date);
                ("dtime_utc", `String "2026-10-25 19:00");
                ("is_active", `Bool true);
                ("usage_fcst", if null_value then `Null else `Int 1);
                ("publication_ts_utc", `String "2026-10-25 18:30:00");
              ];
          ] );
    ]

let valid_payload feed date =
  match feed with
  | "generation" -> generation_payload date
  | "flows" -> flow_payload date
  | "prices" -> price_payload 10.
  | _ -> guidance_payload date

let () =
  check "active cache filename is identified"
    (match Archive.identity_of_filename "prices-2026-10-25.json" with
    | Some identity ->
        identity.feed = "prices"
        && identity.date = "2026-10-25"
        && identity.active
    | None -> false);
  check "archived snapshot filename is identified"
    (match
       Archive.identity_of_filename
         "generation-v2-2026-10-25.json.1800000000.000000-a1b2c3.json"
     with
    | Some identity ->
        identity.feed = "generation"
        && identity.date = "2026-10-25"
        && not identity.active
    | None -> false);
  check "active temporary replacement is not an archive snapshot"
    (Archive.identity_of_filename "prices-2026-10-25.json.tmp" = None)

let () =
  with_directory (fun directory ->
      let date = "2026-10-25" in
      let path = cache_path directory "prices" date in
      let endpoint = "https://api.raporty.pse.pl/api/rce-pln" in
      Store.save ~endpoint path (price_payload 10.) 1_800_000_000.;
      Store.save ~endpoint path (price_payload 10.) 1_800_000_060.;
      Store.save ~endpoint path (price_payload 11.) 1_800_000_120.;
      let snapshots = Archive.scan directory in
      let archive, active, disk = Archive.disk_stats snapshots in
      check "three raw snapshots are archived" (List.length archive = 3);
      check "one active cache file is scanned" (List.length active = 1);
      check "duplicate payload is measured"
        (Normalize.field "duplicatePayloads" disk = `Int 1);
      check "two payload editions are measured"
        (Normalize.field "distinctPayloadEditions" disk = `Int 2);
      check "snapshot source attribution is preserved"
        (List.exists
           (fun snapshot ->
             (not snapshot.Archive.identity.active)
             && Normalize.field "endpoint" snapshot.source = `String endpoint)
           snapshots);
      let compacted = Archive.compact ~directory in
      check "one duplicate is compacted"
        (Normalize.field "duplicateFilesRemoved" compacted = `Int 1);
      let after = Archive.archived (Archive.scan directory) in
      check "both distinct editions remain" (List.length after = 2);
      let index =
        Yojson.Safe.from_file
          (Filename.concat directory "archive-retention-index.json")
      in
      let editions = Normalize.list (Normalize.field "editions" index) in
      check "duplicate retrieval times are indexed"
        (List.exists
           (fun edition ->
             Normalize.field "retrievalCount" edition = `Int 2
             && List.length
                  (Normalize.list (Normalize.field "retrievalTimes" edition))
                = 2)
           editions);
      Store.save ~endpoint path (price_payload 10.) 1_800_000_180.;
      let compacted_again = Archive.compact ~directory in
      check "a repeated duplicate compaction reclaims the new file"
        (Normalize.field "duplicateFilesRemoved" compacted_again = `Int 1);
      let index =
        Yojson.Safe.from_file
          (Filename.concat directory "archive-retention-index.json")
      in
      let editions = Normalize.list (Normalize.field "editions" index) in
      check "repeated compaction preserves earlier retrieval times"
        (List.exists
           (fun edition ->
             Normalize.field "retrievalCount" edition = `Int 3
             && List.length
                  (Normalize.list (Normalize.field "retrievalTimes" edition))
                = 3)
           editions);
      let duplicate_archives =
        Archive.archived (Archive.scan directory)
        |> List.filter (fun snapshot ->
            snapshot.Archive.payload = price_payload 10.)
      in
      check "compaction keeps the newest duplicate for recovery"
        (List.length duplicate_archives = 1
        && (List.hd duplicate_archives).fetched_at = 1_800_000_180.);
      List.iter
        (fun snapshot -> Sys.remove snapshot.Archive.path)
        (Archive.archived (Archive.scan directory));
      let empty_compaction = Archive.compact ~directory in
      check "compacting an empty scan removes no files"
        (Normalize.field "duplicateFilesRemoved" empty_compaction = `Int 0);
      let index =
        Yojson.Safe.from_file
          (Filename.concat directory "archive-retention-index.json")
      in
      let editions = Normalize.list (Normalize.field "editions" index) in
      check "missing files do not erase indexed retrieval history"
        (List.exists
           (fun edition -> Normalize.field "retrievalCount" edition = `Int 3)
           editions))

let () =
  with_directory (fun directory ->
      let date = "2026-10-25" in
      let path = cache_path directory "prices" date in
      Store.save path (price_payload 10.) 1_800_000_000.;
      Store.save path (price_payload 10.) 1_800_000_000.000001;
      ignore (Archive.compact ~directory);
      let index =
        Yojson.Safe.from_file
          (Filename.concat directory "archive-retention-index.json")
      in
      let edition =
        List.hd (Normalize.list (Normalize.field "editions" index))
      in
      check "adjacent microseconds stay distinct in the index"
        (Normalize.field "retrievalCount" edition = `Int 2
        && Normalize.field "retrievalTimes" edition
           = `List
               [
                 `String "2027-01-15T08:00:00.000000Z";
                 `String "2027-01-15T08:00:00.000001Z";
               ]))

let () =
  with_directory (fun directory ->
      let date = "2026-10-25" in
      let path = cache_path directory "prices" date in
      Store.save path (price_payload 10.) 1_800_000_000.;
      let snapshot = List.hd (Archive.archived (Archive.scan directory)) in
      (match Yojson.Safe.from_file snapshot.path with
      | `Assoc fields ->
          Yojson.Safe.to_file snapshot.path
            (`Assoc
               (("payload", price_payload 11.)
               :: List.remove_assoc "payload" fields))
      | _ -> assert false);
      check "digest-corrupt snapshots are rejected"
        (Archive.archived (Archive.scan directory) = []))

let () =
  with_directory (fun directory ->
      let date = "2026-10-25" in
      let path = cache_path directory "prices" date in
      Store.save path (price_payload 10.) 1_800_000_000.;
      let snapshot = List.hd (Archive.archived (Archive.scan directory)) in
      (match Yojson.Safe.from_file snapshot.path with
      | `Assoc fields ->
          Yojson.Safe.to_file snapshot.path
            (`Assoc
               (("payloadDigest", `Int 0)
               :: List.remove_assoc "payloadDigest" fields))
      | _ -> assert false);
      check "malformed checksums are rejected"
        (Archive.archived (Archive.scan directory) = []))

let () =
  with_directory (fun directory ->
      let date = "2026-10-25" in
      let path = cache_path directory "prices" date in
      Store.save path (price_payload 10.) 1_800_000_000.;
      (match Yojson.Safe.from_file path with
      | `Assoc fields ->
          Yojson.Safe.to_file path
            (`Assoc (List.remove_assoc "fetchedAt" fields))
      | _ -> assert false);
      check "envelopes with damaged timestamps are not legacy payloads"
        (not
           (List.exists
              (fun snapshot -> snapshot.Archive.identity.active)
              (Archive.scan directory)));
      Store.save path (price_payload 10.) 1_800_000_000.;
      (match Yojson.Safe.from_file path with
      | `Assoc fields ->
          Yojson.Safe.to_file path (`Assoc (List.remove_assoc "payload" fields))
      | _ -> assert false);
      check "payloadless envelopes are not legacy payloads"
        (not
           (List.exists
              (fun snapshot -> snapshot.Archive.identity.active)
              (Archive.scan directory))))

let () =
  with_directory (fun directory ->
      Store.save
        (cache_path directory "prices" "2026-10-25")
        (price_payload 10.) 1_800_000_000.;
      Store.save
        (cache_path directory "prices" "2026-10-26")
        (price_payload 10.) 1_800_000_060.;
      let _, _, disk = Archive.disk_stats (Archive.scan directory) in
      check "identical payloads on different dates are separate editions"
        (Normalize.field "distinctPayloadEditions" disk = `Int 2
        && Normalize.field "duplicatePayloads" disk = `Int 0))

let () =
  let date = "2026-10-25" in
  check "complete generation measurements count as complete"
    (List.length (Archive.intervals "generation" date (generation_payload date))
    = 1);
  check "null generation measurement is not complete"
    (Archive.intervals "generation" date
       (generation_payload ~null_measurement:true date)
    = []);
  check "null price is not complete"
    (Archive.intervals "prices" date (price_payload_with_value `Null) = []);
  check "null flow value is not complete"
    (Archive.intervals "flows" date (flow_payload ~null_value:true date) = []);
  check "complete flow directions count as complete"
    (List.length (Archive.intervals "flows" date (flow_payload date)) = 1);
  check "null guidance value is not complete"
    (Archive.intervals "guidance" date (guidance_payload ~null_value:true date)
    = []);
  let older_numeric = price_row (`Float 10.) "2026-10-25 19:20:00" in
  let newer_null = price_row `Null "2026-10-25 19:21:00" in
  let newer_numeric = price_row (`Float 11.) "2026-10-25 19:22:00" in
  let payload rows = `Assoc [ ("value", `List rows) ] in
  check "latest null price revision is not complete"
    (Archive.intervals "prices" date (payload [ older_numeric; newer_null ])
    = []);
  check "latest numeric price revision is complete"
    (List.length
       (Archive.intervals "prices" date (payload [ newer_null; newer_numeric ]))
    = 1)

let () =
  with_directory (fun directory ->
      let date = "2026-10-25" in
      Store.save (cache_path directory "prices" date) (price_payload 10.) 1.;
      Unix.putenv "ARCHIVE_READ_ONLY" "1";
      Fun.protect
        ~finally:(fun () -> Unix.putenv "ARCHIVE_READ_ONLY" "")
        (fun () ->
          let calls = ref 0 in
          let result =
            Lwt_main.run
              (Store.get_with ~directory
                 ~fetch:(fun _ ->
                   incr calls;
                   Lwt.fail_with "archive replay must not fetch")
                 ~date ~id:"prices" ~url:"fixture")
          in
          check "read-only archive serves stale cache without revalidation"
            (result.cached
            && result.payload = price_payload 10.
            && result.error = None && !calls = 0)))

let () =
  with_directory (fun backup ->
      let date = "2026-10-25" in
      List.iter
        (fun feed ->
          Store.save
            ~endpoint:("https://example.org/" ^ feed)
            (cache_path backup feed date)
            (valid_payload feed date) 1_800_000_000.)
        Archive.feeds;
      let target = Filename.concat backup "restore-target" in
      let report =
        Store.restore_day ~source_directory:backup ~target_directory:target
          ~date
      in
      check "restore verifies every feed"
        (Normalize.field "verified" report = `Bool true);
      check "restore writes four active cache files"
        (Array.length (Sys.readdir target) = 4);
      check "restored storage cost is reported"
        (match Normalize.field "storageBytes" report with
        | `Int bytes -> bytes > 0
        | _ -> false);
      List.iter
        (fun feed ->
          let path =
            Filename.concat target (Archive.cache_filename feed date)
          in
          match Store.read path with
          | Some (payload, _) ->
              Store.validate ~date feed payload;
              Store.require_displayed_section feed payload
          | None -> failwith ("restored cache unreadable: " ^ path))
        Archive.feeds)

let () =
  with_directory (fun directory ->
      let date = "2026-10-25" in
      Store.save ~endpoint:"https://api.raporty.pse.pl/api/rce-pln"
        (cache_path directory "prices" date)
        (price_payload 10.) 1_800_000_000.;
      let finish =
        match Time.parse_utc "2026-10-25T19:15:00Z" with
        | Some value -> value
        | None -> assert false
      in
      let report = Store.archive_report ~directory ~now:(finish +. 600.) () in
      let price =
        Normalize.list (Normalize.field "feeds" report)
        |> List.find (fun feed -> Normalize.field "id" feed = `String "prices")
      in
      check "latest complete source interval is reported"
        (Normalize.field "end" (Normalize.field "latestCompleteInterval" price)
        = `String "2026-10-25T19:15:00Z");
      check "fresh price interval is not stale"
        (Normalize.field "status" (Normalize.field "freshness" price)
        = `String "ok");
      check "delay observations are reported"
        (Normalize.field "editionCount"
           (Normalize.field "observedPublicationDelayMinutes" price)
        = `Int 1);
      let warning_report =
        Store.archive_report ~directory ~now:(finish +. 90_000.) ()
      in
      let warning_price =
        Normalize.list (Normalize.field "feeds" warning_report)
        |> List.find (fun feed -> Normalize.field "id" feed = `String "prices")
      in
      check "stale but non-critical price interval warns"
        (Normalize.field "status" (Normalize.field "freshness" warning_price)
        = `String "warning");
      check "warning alert is reported for the feed"
        (List.exists
           (fun alert ->
             Normalize.field "feed" alert = `String "prices"
             && Normalize.field "severity" alert = `String "warning")
           (Normalize.list (Normalize.field "alerts" warning_report))))

let () =
  with_directory (fun directory ->
      let report = Store.archive_report ~directory ~now:1_800_000_000. () in
      check "missing archive coverage is critical"
        (Normalize.field "status" report = `String "critical"
        && Normalize.list (Normalize.field "alerts" report) <> []
        && List.for_all
             (fun alert ->
               Normalize.field "severity" alert = `String "critical")
             (Normalize.list (Normalize.field "alerts" report))))

let () =
  with_directory (fun directory ->
      let date = "2026-10-25" in
      let path = cache_path directory "prices" date in
      for index = 0 to 7 do
        Store.save path
          (price_payload ~publication:"2026-10-27 19:15:00"
             (10. +. Float.of_int index))
          (1_800_000_000. +. Float.of_int index)
      done;
      let finish = Option.get (Time.parse_utc "2026-10-25T19:15:00Z") in
      let report = Store.archive_report ~directory ~now:(finish +. 600.) () in
      let price =
        Normalize.list (Normalize.field "feeds" report)
        |> List.find (fun feed -> Normalize.field "id" feed = `String "prices")
      in
      let thresholds = Normalize.field "thresholds" price in
      check "eight editions derive thresholds from observed p95 delay"
        (Normalize.field "warningAfterMinutes" thresholds = `Float 5760.
        && Normalize.field "criticalAfterMinutes" thresholds = `Float 11520.
        && Normalize.field "editionCount"
             (Normalize.field "observedPublicationDelayMinutes" price)
           = `Int 8))

let () =
  with_directory (fun directory ->
      let date = "2026-10-25" in
      let path = cache_path directory "generation" date in
      let first, _ = Option.get (Time.bounds date) in
      let finish = first +. 900. in
      Store.save path (generation_payload date) (finish +. 600.);
      Store.save path (generation_payload date) (finish +. 3000.);
      ignore (Archive.compact ~directory);
      let report = Store.archive_report ~directory ~now:(finish +. 3060.) () in
      let generation =
        Normalize.list (Normalize.field "feeds" report)
        |> List.find (fun feed ->
            Normalize.field "id" feed = `String "generation")
      in
      check "compacted generation keeps first retrieval delay sample"
        (Normalize.field "p50"
           (Normalize.field "observedPublicationDelayMinutes" generation)
        = `Float 10.))

let () =
  let now = 1_800_000_000. in
  let expired =
    ( cache_path "data" "prices" "2026-10-25",
      (now -. 10., "expired date failure") )
  in
  let active =
    ( cache_path "data" "prices" "2026-10-26",
      (now +. 50., "active date failure") )
  in
  let reports = Store.retry_reports_from ~now [ expired; active ] in
  check "expired retry on another date does not shadow an active retry"
    (match reports with
    | [ (feed, until, reason) ] ->
        feed = "prices" && until = now +. 50. && reason = "active date failure"
    | _ -> false);
  check "expired retries are omitted"
    (Store.retry_reports_from ~now [ expired ] = [])

let () =
  with_directory (fun directory ->
      let path = cache_path directory "prices" "2026-10-25" in
      let payload = price_payload 10. in
      Store.save path payload 1_800_000_000.1;
      let fields =
        match Yojson.Safe.from_file path with
        | `Assoc fields -> fields
        | _ -> assert false
      in
      let reject name fields =
        Yojson.Safe.to_file path (`Assoc fields);
        check name (Store.read path = None && Archive.read_snapshot path = None)
      in
      reject "a damaged schema cannot be mistaken for a legacy cache"
        (("schemaVersion", `String "2")
        :: List.remove_assoc "schemaVersion" fields);
      reject "served v2 cache must have a checksum"
        (List.remove_assoc "payloadDigest" fields);
      reject "valid readings with a mismatched checksum cannot be served"
        (("payload", price_payload 11.) :: List.remove_assoc "payload" fields);
      reject "invalid timestamps cannot break health reports"
        (("fetchedAt", `Float 1e30) :: List.remove_assoc "fetchedAt" fields);
      reject "retrievedAt must agree with fetchedAt"
        (("retrievedAt", `String (Time.iso 1.))
        :: List.remove_assoc "retrievedAt" fields);
      Yojson.Safe.to_file path
        (`Assoc [ ("fetchedAt", `Float 2.); ("payload", payload) ]);
      check "legacy cache without a digest still works"
        (Store.read path = Some (payload, 2.)))

let () =
  with_directory (fun directory ->
      let path = cache_path directory "prices" "2026-10-25" in
      let index_path =
        Filename.concat directory "archive-retention-index.json"
      in
      let save endpoint fetched =
        Store.save ~endpoint path (price_payload 10.) fetched
      in
      let compact () = ignore (Archive.compact ~directory) in
      save "original" 1.;
      save "revised" 2.;
      compact ();
      save "original" 3.;
      compact ();
      compact ();
      let index = Yojson.Safe.from_file index_path in
      let edition =
        List.hd (Normalize.list (Normalize.field "editions" index))
      in
      let times endpoint =
        Normalize.list (Normalize.field "sourceHistory" edition)
        |> List.find (fun item ->
            Normalize.field "endpoint" (Normalize.field "source" item)
            = `String endpoint)
        |> Normalize.field "retrievalTimes"
      in
      let time t = `String (Archive.precise_iso t) in
      check "changed attribution survives repeated compaction"
        (times "original" = `List [ time 1.; time 3. ]
        && times "revised" = `List [ time 2. ]);
      save "revised" 4.;
      let damaged =
        `Assoc
          [ ("schemaVersion", `Int 1); ("editions", `List [ edition; `Null ]) ]
      in
      Yojson.Safe.to_file index_path damaged;
      check "invalid index blocks compaction"
        (try
           compact ();
           false
         with Failure _ -> true);
      check "invalid index and unindexed snapshots remain untouched"
        (Yojson.Safe.from_file index_path = damaged
        && List.length (Archive.archived (Archive.scan directory)) = 2))

let () =
  let date = "2026-10-25" in
  let first, _ = Option.get (Time.bounds date) in
  let samples fetched_at payload =
    Archive.publication_delay_samples "generation" ~date ~fetched_at payload
  in
  let payload = generation_payload date in
  check "incomplete rows are not publication delay evidence"
    (samples (first +. 1200.) (generation_payload ~null_measurement:true date)
    = []);
  check "future generation rows are not evidence of instant publication"
    (samples first payload = []);
  check "a retrieval more than a day after the interval is a backfill"
    (samples (first +. 900. +. 86401.) payload = [])

let () =
  with_directory (fun backup ->
      let date = "2026-10-25" in
      let fetched_at feed = if feed = "prices" then 0. else 10. in
      List.iter
        (fun feed ->
          let path = cache_path backup feed date ^ ".legacy.json" in
          Yojson.Safe.to_file path (valid_payload feed date);
          Unix.utimes path 1. (fetched_at feed))
        Archive.feeds;
      let target = Filename.concat backup "restored" in
      let report =
        Store.restore_day ~source_directory:backup ~target_directory:target
          ~date
      in
      check "raw restore verifies the retrieval time as well as payload"
        (Normalize.field "verified" report = `Bool true
        && List.for_all
             (fun feed ->
               Normalize.field "retrievedAtMatches"
                 (Normalize.field "comparison" feed)
               = `Bool true)
             (Normalize.list (Normalize.field "feeds" report)));
      List.iter
        (fun feed ->
          check
            "legacy raw files retain their retrieval time in the live reader"
            (Store.read (cache_path target feed date)
            = Some (valid_payload feed date, fetched_at feed)))
        Archive.feeds;
      let health =
        Store.archive_report ~directory:target ~now:1_800_000_000. ()
      in
      let prices =
        Normalize.list (Normalize.field "feeds" health)
        |> List.find (fun feed -> Normalize.field "id" feed = `String "prices")
      in
      check "an epoch timestamp is distinct from never fetched"
        (Normalize.field "lastSuccessfulFetch" prices
        = `String "1970-01-01T00:00:00Z"))

let () =
  with_directory (fun backup ->
      let date = "2026-10-25" in
      List.iter
        (fun feed ->
          Store.save (cache_path backup feed date) (valid_payload feed date) 10.)
        Archive.feeds;
      let path = cache_path backup "prices" date in
      Store.save path (price_payload 42.) 20.;
      Store.save path (price_payload 43.) 30.;
      let corrupt snapshot =
        match Yojson.Safe.from_file snapshot.Archive.path with
        | `Assoc fields ->
            Yojson.Safe.to_file snapshot.path
              (`Assoc (List.remove_assoc "payloadDigest" fields))
        | _ -> assert false
      in
      Archive.scan backup
      |> List.filter (fun snapshot -> snapshot.Archive.fetched_at = 30.)
      |> List.iter corrupt;
      let target = Filename.concat backup "restored" in
      ignore
        (Store.restore_day ~source_directory:backup ~target_directory:target
           ~date);
      check
        "corrupt active and newest archived envelopes fall back to the last \
         intact edition"
        (Store.read (cache_path target "prices" date)
        = Some (price_payload 42., 20.));
      check "restore refuses to overwrite a populated directory"
        (try
           ignore
             (Store.restore_day ~source_directory:backup
                ~target_directory:target ~date);
           false
         with Invalid_argument _ -> true))

let () =
  with_directory (fun backup ->
      let date = "2026-10-25" in
      List.iter
        (fun feed ->
          Store.save (cache_path backup feed date) (valid_payload feed date) 10.)
        Archive.feeds;
      (* The digest is valid, but the payload belongs to a different day. *)
      let row = price_row (`Int 40) "2027-10-25 19:20:00" in
      let wrong_day =
        match row with
        | `Assoc fields ->
            `Assoc
              (("dtime_utc", `String "2027-10-25 19:15")
              :: List.remove_assoc "dtime_utc" fields)
        | _ -> assert false
      in
      Store.save
        (cache_path backup "prices" date)
        (`Assoc [ ("value", `List [ wrong_day ]) ])
        20.;
      let report =
        Store.archive_report ~directory:backup ~now:1_800_000_000. ()
      in
      let prices =
        Normalize.list (Normalize.field "feeds" report)
        |> List.find (fun feed -> Normalize.field "id" feed = `String "prices")
      in
      check
        "invalid active rows cannot signal freshness or supply delay evidence"
        (Normalize.field "latestCompleteInterval" prices = `Null
        && Normalize.field "lastSuccessfulFetch" prices = `String (Time.iso 10.)
        && Normalize.field "editionCount"
             (Normalize.field "observedPublicationDelayMinutes" prices)
           = `Int 1
        && Normalize.field "snapshotCount" (Normalize.field "disk" prices)
           = `Int 2);
      let target = Filename.concat backup "restored" in
      ignore
        (Store.restore_day ~source_directory:backup ~target_directory:target
           ~date);
      check "restore falls back to the newest edition accepted by the service"
        (Store.read (cache_path target "prices" date)
        = Some (price_payload 10., 10.)))

let () =
  with_directory (fun directory ->
      let path = cache_path directory "prices" "2026-10-25" in
      let index_path =
        Filename.concat directory "archive-retention-index.json"
      in
      let save = Store.save ~endpoint:"original" path (price_payload 10.) in
      save 1_800_000_000.1;
      ignore (Archive.compact ~directory);
      save 1_800_000_060.;
      let entry =
        Yojson.Safe.from_file index_path
        |> Normalize.field "editions" |> Normalize.list |> List.hd
      in
      let write_index time source =
        let fields =
          match entry with `Assoc fields -> fields | _ -> assert false
        in
        let edition =
          `Assoc
            (List.map
               (function
                 | "retrievalTimes", _ ->
                     ("retrievalTimes", `List [ `String time ])
                 | (("firstRetrievedAt" | "lastRetrievedAt") as key), _ ->
                     (key, `String time)
                 | "source", _ -> ("source", source)
                 | field -> field)
               fields)
        in
        let index =
          `Assoc [ ("schemaVersion", `Int 1); ("editions", `List [ edition ]) ]
        in
        Yojson.Safe.to_file index_path index;
        index
      in
      let reject time source =
        let index = write_index time source in
        check "a retained filename alone cannot authorize deleting a snapshot"
          (try
             ignore (Archive.compact ~directory);
             false
           with Failure _ -> true);
        check
          "mismatched retrieval history leaves both snapshots and index intact"
          (Yojson.Safe.from_file index_path = index
          && List.length (Archive.archived (Archive.scan directory)) = 2)
      in
      let source = Normalize.field "source" entry in
      reject "2027-01-15T08:00:01.100000Z" source;
      reject "2027-01-15T08:00:00.100000Z"
        (`Assoc [ ("endpoint", `String "unrelated") ]);
      let truncated = "2027-01-15T08:00:00.099999Z" in
      ignore (write_index truncated source);
      ignore (Archive.compact ~directory);
      let times =
        Yojson.Safe.from_file index_path
        |> Normalize.field "editions" |> Normalize.list |> List.hd
        |> Normalize.field "retrievalTimes"
      in
      check "legacy truncated retrieval stays indexed exactly once"
        (times
        = `List [ `String truncated; `String "2027-01-15T08:01:00.000000Z" ]))

let () =
  with_directory (fun directory ->
      let date = "2026-10-25" in
      let path = cache_path directory "generation" date in
      let endpoint = Power_chart.endpoint date in
      let expected = Archive.source_attribution_json ~endpoint "generation" in
      List.iter
        (fun source ->
          Yojson.Safe.to_file path
            (`Assoc
               [
                 ("payload", `List []);
                 ("fetchedAt", `Float 1_800_000_000.);
                 ("source", source);
               ]);
          let snapshot = Option.get (Archive.read_snapshot path) in
          check "chart envelope without endpoint retains chart attribution"
            (Archive.source_snapshot_json snapshot = expected))
        [ `Null; Archive.source_attribution_json "generation" ])
