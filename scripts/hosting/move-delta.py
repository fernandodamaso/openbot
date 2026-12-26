import errno
import gzip
import os
import re
import stat
import sys

ROOTS = (b"./home/user", b"./srv/openbot-hosted")
TEMPORARY = (b"./tmp/", b"./var/tmp/")
GONE = (errno.ENOENT, errno.ENOTDIR)
ESCAPE = re.compile(rb"\\([0-7]{3}|.)", re.DOTALL)
ESCAPED = {
    b"a": b"\a",
    b"b": b"\b",
    b"f": b"\f",
    b"n": b"\n",
    b"r": b"\r",
    b"t": b"\t",
    b"v": b"\v",
    b"\\": b"\\",
}
NOTHING = (None, None)


def plain(escaped):
    if b"\\" not in escaped:
        return escaped

    def character(match):
        code = match.group(1)
        return bytes([int(code, 8)]) if len(code) == 3 else ESCAPED[code]

    return ESCAPE.sub(character, escaped)


def kind_of(status):
    return stat.S_IFMT(status.st_mode)


def list_members(tolerant):
    output = sys.stdout.buffer
    for line in sys.stdin.buffer:
        path = line.rstrip(b"\n")
        if len(path) > 1:
            path = path.rstrip(b"/")
        try:
            status = os.lstat(plain(path))
        except OSError as error:
            if tolerant and error.errno in GONE:
                continue
            raise
        output.write(
            b"%s\t%d\t%d\t%d\t%d\t%d\t%d\n"
            % (
                path,
                kind_of(status),
                stat.S_IMODE(status.st_mode),
                status.st_size,
                status.st_mtime_ns,
                status.st_ctime_ns,
                status.st_ino,
            )
        )


def entries(name):
    if name == "-":
        return
    with gzip.open(name, "rb") as listing:
        for line in listing:
            path, state = line.rstrip(b"\n").split(b"\t", 1)
            yield path, state


def paired(old_name, new_name):
    old_entries = entries(old_name)
    new_entries = entries(new_name)
    old = next(old_entries, NOTHING)
    new = next(new_entries, NOTHING)
    while old[0] is not None or new[0] is not None:
        if new[0] is None or (old[0] is not None and old[0] < new[0]):
            yield old[0], old[1], None
            old = next(old_entries, NOTHING)
        elif old[0] is None or new[0] < old[0]:
            yield new[0], None, new[1]
            new = next(new_entries, NOTHING)
        else:
            yield old[0], old[1], new[1]
            old = next(old_entries, NOTHING)
            new = next(new_entries, NOTHING)


def has_other_kind(old, new):
    return new is None or old.split(b"\t", 1)[0] != new.split(b"\t", 1)[0]


def in_roots(path):
    return path in ROOTS or path.startswith(tuple(root + b"/" for root in ROOTS))


def add_parents(folders, path):
    while in_roots(path) and path not in ROOTS:
        path = path.rpartition(b"/")[0]
        if path in folders:
            return
        folders.add(path)


def make_delta(old_name, new_name, apply_name, send_name, copy):
    folders = set()
    with gzip.open(apply_name, "wb", 1) as apply:
        apply.write(b"copy %s\n" % copy.encode())
        if old_name != "-":
            folders.update(ROOTS)
            for path, old, new in paired(old_name, new_name):
                if old == new:
                    continue
                add_parents(folders, path)
                if old is not None and has_other_kind(old, new):
                    apply.write(b"r\t%s\n" % path)
            for path in sorted(folders):
                apply.write(b"d\t%s\n" % path)
    count = 0
    with gzip.open(send_name, "wb", 1) as send:
        for path, old, new in paired(old_name, new_name):
            if new is not None and (old != new or path in folders):
                send.write(plain(path) + b"\0")
                count += 1
    print(count)


def open_folder(path):
    try:
        status = os.lstat(path)
    except OSError as error:
        if error.errno in GONE:
            return
        raise
    if stat.S_ISDIR(status.st_mode):
        os.chmod(path, stat.S_IMODE(status.st_mode) | stat.S_IRWXU)


def remove(path):
    try:
        if stat.S_ISDIR(os.lstat(path).st_mode):
            os.rmdir(path)
        else:
            os.unlink(path)
    except OSError as error:
        if error.errno not in (*GONE, errno.ENOTEMPTY):
            raise


def apply_delta():
    removed = []
    folders = []
    sys.stdin.buffer.readline()
    for line in sys.stdin.buffer:
        action, _, escaped = line.rstrip(b"\n").partition(b"\t")
        path = plain(escaped)
        if not in_roots(path) or b".." in path.split(b"/"):
            raise SystemExit("The copy names a path outside the server data.")
        if action == b"r":
            removed.append(path)
        elif action == b"d":
            folders.append(path)
        else:
            raise SystemExit("The copy has an unknown record.")
    for path in folders:
        open_folder(path)
    for path in reversed(removed):
        remove(path)


def is_same(path, state):
    kind, _, size, mtime, _, _ = (int(value) for value in state.split(b"\t"))
    try:
        status = os.lstat(path)
    except OSError as error:
        if error.errno in GONE:
            return False
        raise
    if kind_of(status) != kind:
        return False
    if kind != stat.S_IFREG:
        return True
    return status.st_size == size and status.st_mtime_ns // 10**9 == mtime // 10**9


def count_same():
    count = 0
    for line in sys.stdin.buffer:
        path, state = line.rstrip(b"\n").split(b"\t", 1)
        if not path.startswith(TEMPORARY) and is_same(plain(path), state):
            count += 1
    print(count)


def main():
    os.chdir("/")
    command, *values = sys.argv[1:]
    if command == "list":
        list_members(values == ["live"])
    elif command == "delta":
        make_delta(*values)
    elif command == "apply":
        apply_delta()
    elif command == "verify":
        count_same()
    else:
        raise SystemExit("usage: move-delta.py list|delta|apply|verify")


main()
