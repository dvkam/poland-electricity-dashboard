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

let empty_payload feed =
  if feed = "generation" then `Assoc [ ("data", `List []) ]
  else `Assoc [ ("value", `List []) ]

let price_payload value =
  `Assoc
    [
      ( "value",
        `List
          [
            `Assoc
              [
                ("business_date", `String "2026-10-25");
                ("dtime_utc", `String "2026-10-25 19:15");
                ("period_utc", `String "19:00 - 19:15");
                ("rce_pln", `Float value);
                ("publication_ts_utc", `String "2026-10-24 12:09:21.062");
              ];
          ] );
    ]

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
           editions))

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
            (empty_payload feed) 1_800_000_000.)
        Archive.feeds;
      let target = Filename.concat backup "restore-target" in
      let report =
        Archive.restore_day ~source_directory:backup ~target_directory:target
          ~date
      in
      check "restore verifies every feed"
        (Normalize.field "verified" report = `Bool true);
      check "restore writes four active cache files"
        (Array.length (Sys.readdir target) = 4);
      check "restored storage cost is reported"
        (match Normalize.field "storageBytes" report with
        | `Int bytes -> bytes > 0
        | _ -> false))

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
      let report = Archive.monitor_json ~directory ~now:(finish +. 600.) () in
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
        = `Int 1))
