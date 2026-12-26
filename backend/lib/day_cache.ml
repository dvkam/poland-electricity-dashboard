(* A partial day is stable only while its absent sources are still in
   exactly the same retry window. A newly installed snapshot wins at once. *)
type stamp =
  | Present of { inode : int; size : int; modified : float }
  | Missing of float * string

type representation = { body : string; etag : string }
type entry = { stamps : stamp list; expires : float; day : representation }
type t = { capacity : int; mutable entries : (string * entry) list }

let representation body =
  let digest = Digest.BLAKE256.(to_hex (string body)) in
  { body; etag = "\"" ^ digest ^ "\"" }

let matches day headers =
  match List.map String.trim headers with
  | [ "*" ] -> true
  | values ->
      List.exists
        (fun value ->
          String.split_on_char ',' value
          |> List.exists (fun tag ->
              let tag = String.trim tag in
              tag = day.etag || tag = "W/" ^ day.etag))
        values

let create ~capacity = { capacity; entries = [] }

let stamps ~retry paths =
  let stamp path =
    match (Unix.stat path, retry path) with
    | stat, None ->
        Present
          { inode = stat.st_ino; size = stat.st_size; modified = stat.st_mtime }
    | _, Some _ -> raise Exit
    | exception Unix.Unix_error (Unix.ENOENT, _, _) -> (
        match retry path with
        | Some (until, reason) -> Missing (until, reason)
        | None -> raise Exit)
  in
  try Some (List.map stamp paths) with Exit | Unix.Unix_error _ -> None

let remember cache key entry =
  cache.entries <-
    List.take cache.capacity
      ((key, entry) :: List.remove_assoc key cache.entries)

let load ?(retry = fun _ -> None) cache ~date ~paths ~now ~assemble =
  let before = stamps ~retry paths in
  match (List.assoc_opt date cache.entries, before) with
  | Some entry, Some stamps when entry.expires > now () && stamps = entry.stamps
    ->
      remember cache date entry;
      Lwt.return entry.day
  | _ ->
      cache.entries <- List.remove_assoc date cache.entries;
      Lwt.map
        (fun (body, expires) ->
          let day = representation body in
          (* Another request may publish a revision while this one waits for a feed. *)
          (match (before, expires) with
          | Some stamps_before, Some expires
            when expires > now () && stamps ~retry paths = before ->
              remember cache date { stamps = stamps_before; expires; day }
          | _ -> ());
          day)
        (assemble ())
