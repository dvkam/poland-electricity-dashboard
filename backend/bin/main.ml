open Lwt.Infix

let json_string ?(status = `OK) body =
  let headers =
    Cohttp.Header.of_list
      [
        ("content-type", "application/json; charset=utf-8");
        ("cache-control", "no-store");
        ("x-content-type-options", "nosniff");
      ]
  in
  Cohttp_lwt_unix.Server.respond_string ~status ~headers ~body ()

let json ?status body = json_string ?status (Yojson.Safe.to_string body)
let service = ("service", `String "prad-polski-ocaml")

(* Container probes should not parse every archived snapshot. The detailed
   source and retention check remains available on /api/health. *)
let readiness () =
  let directory = Grid.Store.directory in
  let permissions = [ Unix.R_OK; Unix.X_OK ] in
  let permissions =
    if Grid.Store.archive_read_only () then permissions
    else Unix.W_OK :: permissions
  in
  Lwt.catch
    (fun () ->
      Lwt_unix.stat directory >>= fun stat ->
      if stat.st_kind <> Unix.S_DIR then Lwt.fail_with "Not a data directory"
      else
        Lwt_unix.access directory permissions >>= fun () ->
        json (`Assoc [ ("status", `String "ok"); service ]))
    (fun error ->
      prerr_endline ("Readiness check failed: " ^ Printexc.to_string error);
      json ~status:`Service_unavailable
        (`Assoc [ ("error", `String "Data directory unavailable") ]))

let callback _ request _body =
  let uri = Cohttp.Request.uri request in
  if Cohttp.Request.meth request <> `GET then
    json ~status:`Method_not_allowed
      (`Assoc [ ("error", `String "Only GET is supported") ])
  else
    match Uri.path uri with
    | "/api/ready" -> readiness ()
    | "/api/health" ->
        Lwt.catch
          (fun () ->
            Grid.Store.monitor_json () >>= fun archive ->
            json
              (`Assoc
                 [
                   ("status", `String "ok");
                   service;
                   ("ocaml", `String Sys.ocaml_version);
                   ("sources", archive);
                 ]))
          (fun error ->
            prerr_endline ("Health monitor failed: " ^ Printexc.to_string error);
            json ~status:`Service_unavailable
              (`Assoc [ ("error", `String "Health monitor unavailable") ]))
    | "/api/v1/day" ->
        let date =
          Option.value
            ~default:(Grid.Time.today (Unix.gettimeofday ()))
            (Uri.get_query_param uri "date")
        in
        if
          Option.is_none (Grid.Time.date_parts date)
          || date < "2024-06-14"
          || date > Grid.Time.today (Unix.gettimeofday ())
        then
          json ~status:`Bad_request
            (`Assoc
               [ ("error", `String "Wybierz datę od 2024-06-14 do dzisiaj.") ])
        else
          Lwt.catch
            (fun () ->
              Grid.Store.load_day date >>= Grid.Day_response.respond request)
            (fun error ->
              prerr_endline (Printexc.to_string error);
              json ~status:`Service_unavailable
                (`Assoc
                   [
                     ( "error",
                       `String "Dane są chwilowo niedostępne. Spróbuj ponownie."
                     );
                   ]))
    | _ -> json ~status:`Not_found (`Assoc [ ("error", `String "Not found") ])

let () =
  Grid.Store.ensure_directory Grid.Store.directory;
  let port =
    Option.value ~default:"8080" (Sys.getenv_opt "PORT") |> int_of_string
  in
  let host = Option.value ~default:"127.0.0.1" (Sys.getenv_opt "HOST") in
  let address = Unix.inet_addr_of_string host in
  Printf.printf "Prąd Polski API — OCaml %s — http://%s:%d\n%!"
    Sys.ocaml_version host port;
  let socket = Lwt_unix.socket Unix.PF_INET Unix.SOCK_STREAM 0 in
  Lwt_unix.setsockopt socket Unix.SO_REUSEADDR true;
  let rec refresh_loop () =
    Lwt.catch
      (fun () ->
        Grid.Store.load_day (Grid.Time.today (Unix.gettimeofday ()))
        >|= fun _ -> ())
      (fun error ->
        prerr_endline (Printexc.to_string error);
        Lwt.return_unit)
    >>= fun () -> Lwt_unix.sleep 300. >>= refresh_loop
  in
  let rec archive_maintenance_loop () =
    Lwt_unix.sleep 86400. >>= fun () ->
    Lwt.catch
      (fun () ->
        Lwt_preemptive.detach
          (fun () ->
            ignore (Grid.Archive.compact ~directory:Grid.Store.directory))
          ())
      (fun error ->
        prerr_endline ("Archive compaction failed: " ^ Printexc.to_string error);
        Lwt.return_unit)
    >>= archive_maintenance_loop
  in
  Lwt.async refresh_loop;
  if not (Grid.Store.archive_read_only ()) then
    Lwt.async archive_maintenance_loop;
  Lwt_main.run
    ( Lwt_unix.bind socket (Unix.ADDR_INET (address, port)) >>= fun () ->
      Lwt_unix.listen socket 128;
      Cohttp_lwt_unix.Server.create
        ~mode:(`TCP (`Socket socket))
        (Cohttp_lwt_unix.Server.make ~callback ()) )
