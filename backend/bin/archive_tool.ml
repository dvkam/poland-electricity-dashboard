let usage =
  "Usage:\n\
  \  archive_tool report DATA_DIR\n\
  \  archive_tool compact DATA_DIR\n\
  \  archive_tool restore BACKUP_DIR EMPTY_TARGET_DIR YYYY-MM-DD"

let () =
  try
    match Array.to_list Sys.argv with
    | [ _; "report"; directory ] ->
        Grid.Archive.monitor_json ~directory ~now:(Unix.gettimeofday ()) ()
        |> Yojson.Safe.pretty_to_channel stdout
    | [ _; "compact"; directory ] ->
        Grid.Archive.compact ~directory |> Yojson.Safe.pretty_to_channel stdout
    | [ _; "restore"; backup; target; date ] ->
        let started = Unix.gettimeofday () in
        let report =
          Grid.Archive.restore_day ~source_directory:backup
            ~target_directory:target ~date
        in
        List.iter
          (fun feed ->
            let path =
              Filename.concat target (Grid.Archive.cache_filename feed date)
            in
            match Grid.Store.read path with
            | Some (payload, _) ->
                Grid.Store.validate ~date feed payload;
                Grid.Store.require_displayed_section feed payload
            | None -> failwith ("Restored cache is unreadable: " ^ path))
          Grid.Archive.feeds;
        let elapsed = Unix.gettimeofday () -. started in
        let report =
          match report with
          | `Assoc fields ->
              `Assoc
                (fields
                @ [
                    ( "recoverySeconds",
                      `Float
                        (Float.of_int (int_of_float ((elapsed *. 1000.) +. 0.5))
                        /. 1000.) );
                    ("targetDirectory", `String target);
                  ])
          | other -> other
        in
        Yojson.Safe.pretty_to_channel stdout report;
        if Grid.Normalize.field "verified" report <> `Bool true then exit 1
    | _ ->
        prerr_endline usage;
        exit 2
  with exn ->
    prerr_endline (Printexc.to_string exn);
    exit 2
