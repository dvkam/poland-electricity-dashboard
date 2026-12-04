let respond request (day : Day_cache.representation) =
  let headers =
    Cohttp.Header.of_list
      [
        ("content-type", "application/json; charset=utf-8");
        ("cache-control", "private, no-cache");
        ("x-content-type-options", "nosniff");
        ("etag", day.etag);
      ]
  in
  let validators =
    Cohttp.Header.get_multi (Cohttp.Request.headers request) "if-none-match"
  in
  if Day_cache.matches day validators then
    Cohttp_lwt_unix.Server.respond ~status:`Not_modified ~headers ~body:`Empty
      ()
  else
    Cohttp_lwt_unix.Server.respond_string ~status:`OK ~headers ~body:day.body ()
