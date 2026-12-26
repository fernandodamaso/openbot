import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { z } from "zod";

const NAME = "pool-move-live-copy-e2e";
const ROOT = resolve(import.meta.dirname, "../..");
const HOSTING = join(ROOT, "scripts", "hosting");
const OUT = join(ROOT, ".openbot-build", NAME);
const IMAGE = `openbot-${NAME}:ubuntu-24.04`;
const VOLUME = `openbot-${NAME}-${process.pid}`;
const SOURCE = `${VOLUME}-source`;
const TARGET = `${VOLUME}-target`;
const MOVE = "bash /root/openbot-hosting/move-from-boat.sh";
const logger = createOpenBotLogger(NAME);

const SYSTEMCTL = `#!/bin/bash
echo "$*" >>/e2e/systemctl.log
case $1 in
  is-active | is-enabled) exit 1 ;;
esac
exit 0
`;

const MACHINE = `set -euo pipefail
install -d -m 0755 /opt/OpenBot/hosted /opt/OpenBot/app /srv/openbot-hosted /root/openbot-hosting
chown user:user /srv/openbot-hosted
chmod 0700 /srv/openbot-hosted
printf 'user\\n' >/opt/OpenBot/hosted/service-user
printf 'X-AppImage-Version=1.2.3\\n' >/opt/OpenBot/app/openbot.desktop
install -m 0755 /e2e/systemctl /usr/local/sbin/systemctl
cp -a /e2e/hosting/. /root/openbot-hosting/
chmod -R go-rwx /root
`;

const FIXTURE = `set -euo pipefail
install -d -m 0755 /opt/customer-tool
echo tool >/opt/customer-tool/run
echo scratch >/tmp/customer-scratch
chown -R user:user /opt/customer-tool /tmp/customer-scratch
echo '5 4 * * * true' | crontab -u user -
runuser -u user -- bash -euo pipefail <<'USER'
umask 022
cd /home/user
mkdir -p .local/bin .config/OpenBot .config/openbot-hosted OpenBot/Shared/Data /srv/openbot-hosted/keyrings
printf secret >.config/openbot-hosted/keyring-password
printf keyring >/srv/openbot-hosted/keyrings/login.keyring
for db in .config/OpenBot/openbot.db OpenBot/Shared/Data/agent-data.db; do
  python3 - "$db" <<'PY'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
db.execute("PRAGMA journal_mode=WAL")
db.execute("CREATE TABLE rows (id INTEGER PRIMARY KEY, text TEXT)")
db.executemany("INSERT INTO rows (text) VALUES (?)", [("x" * 200,)] * 20000)
db.commit()
PY
done
mkdir -p work/{same,change,remove/deep/er,rename,kinds,links,locked,odd,churn,closed/inner} .cache/pip .npm/_cacache
head -c 60000000 /dev/urandom >work/same/large.bin
head -c 4096 /dev/zero >work/change/mapped.bin
for i in $(seq 400); do echo "$i" >"work/same/$i"; echo "$i" >"work/remove/deep/er/$i"; echo "$i" >"work/rename/$i"; done
echo before >work/change/content
echo before >work/change/same-size-and-time
touch -d '2020-01-01 00:00:00' work/change/same-size-and-time
echo mode >work/change/mode
echo attribute >work/change/attribute
echo acl >work/change/acl
ln -s same work/change/symlink
echo file >work/kinds/file-to-folder
mkdir work/kinds/folder-to-file work/kinds/folder-to-link
echo child >work/kinds/folder-to-file/child
echo child >work/kinds/folder-to-link/child
ln -s ../same work/kinds/link-to-folder
echo linked >work/links/a
ln work/links/a work/links/b
ln work/links/a work/links/c
echo apart >work/links/d
echo module >work/locked/module
echo old >work/locked/old
echo inner >work/closed/inner/file
chmod 0555 work/locked
chmod 0000 work/closed
printf 'odd' >"work/odd/$(printf 'new\\nline')"
printf 'odd' >"work/odd/$(printf 'tab\\there')"
printf 'odd' >'work/odd/back\\slash'
printf 'odd' >'work/odd/za\u017c\u00f3\u0142\u0107 *[a]?'
printf 'odd' >"work/odd/$(printf 'raw\\377byte')"
printf 'odd' >work/odd/-dash
printf 'odd' >work/odd-sibling
mkfifo work/odd/pipe
python3 -c 'import socket; socket.socket(socket.AF_UNIX).bind("work/odd/socket")'
echo cached >.cache/pip/file
echo cached >.npm/_cacache/file
USER
`;

const PROGRAM = `import mmap, os, sqlite3, time
os.chdir("/home/user")
databases = [sqlite3.connect(path) for path in (".config/OpenBot/openbot.db", "OpenBot/Shared/Data/agent-data.db")]
mapped = open("work/change/mapped.bin", "r+b")
view = mmap.mmap(mapped.fileno(), 0)
count = 0
while True:
  count += 1
  view[count % 4096] = count % 251
  for database in databases:
    database.execute("INSERT INTO rows (text) VALUES (?)", (str(count),))
    database.commit()
  name = f"work/churn/{count}"
  with open(name, "w") as file:
    file.write(str(count))
  if count > 20 and count % 10:
    os.unlink(f"work/churn/{count - 5}") if os.path.exists(f"work/churn/{count - 5}") else None
  time.sleep(0.002)
`;

const CHANGES = `set -euo pipefail
cd /home/user/work
echo after >>change/content
echo AFTER! >change/same-size-and-time
touch -d '2020-01-01 00:00:00' change/same-size-and-time
printf 'BEFORE' | dd of=change/same-size-and-time conv=notrunc status=none
touch -d '2020-01-01 00:00:00' change/same-size-and-time
chmod 0600 change/mode
setfattr -n user.note -v changed change/attribute
setfacl -m u:daemon:r change/acl
ln -sfn remove change/symlink
rm -rf remove/deep
mv rename renamed
rm kinds/file-to-folder && mkdir kinds/file-to-folder && echo child >kinds/file-to-folder/child
rm -rf kinds/folder-to-file && echo file >kinds/folder-to-file
rm -rf kinds/folder-to-link && ln -s ../same kinds/folder-to-link
rm kinds/link-to-folder && mkdir kinds/link-to-folder && echo child >kinds/link-to-folder/child
echo more >>links/a
rm links/c
ln links/d links/e
chmod 0755 locked && rm locked/old && echo new >locked/new && chmod 0555 locked
chmod 0700 closed && echo more >>closed/inner/file && echo new >closed/inner/new && chmod 0000 closed
rm "odd/$(printf 'new\\nline')"
echo more >>"odd/$(printf 'tab\\there')"
echo more >>'odd/back\\slash'
echo more >>"odd/$(printf 'raw\\377byte')"
printf 'odd' >"odd/$(printf 'second\\nline')"
mkdir empty
`;

const STATE = `import hashlib, json, os, stat, sys
EXCLUDED = ("/home/user/.cache/pip", "/home/user/.npm/_cacache")
result, inodes = {}, {}
def add(path):
  status = os.lstat(path)
  if path in EXCLUDED or stat.S_ISSOCK(status.st_mode):
    return
  kind = stat.S_IFMT(status.st_mode)
  row = [oct(status.st_mode), status.st_uid]
  if kind != stat.S_IFDIR or path not in ("/srv/openbot-hosted", "/tmp"):
    row.append(status.st_mtime_ns)
  if kind == stat.S_IFREG:
    row += [status.st_size, hashlib.sha256(open(path, "rb").read()).hexdigest()]
    if status.st_nlink > 1:
      inodes.setdefault(status.st_ino, []).append(repr(path))
  if kind == stat.S_IFLNK:
    row.append(os.readlink(path))
  else:
    row.append(sorted((name, os.getxattr(path, name).hex()) for name in os.listxattr(path) if name.startswith(("user.", "system."))))
  result[repr(os.fsencode(path))] = row
  if kind == stat.S_IFDIR:
    for name in sorted(os.listdir(path)):
      add(os.path.join(path, name))
for root in ("/home/user", "/srv/openbot-hosted", "/opt/customer-tool", "/tmp/customer-scratch"):
  add(root)
json.dump({"files": result, "links": sorted(sorted(names) for names in inodes.values())}, sys.stdout)
`;

const checks: { name: string; passed: boolean; detail?: unknown }[] = [];
const check = (name: string, passed: boolean, detail?: unknown) =>
  checks.push({ name, passed, ...(passed ? {} : { detail }) });

function docker(args: string[], input?: string) {
  const result = spawnSync("docker", args, { input, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function exec(container: string, script: string) {
  return docker(["exec", "-i", container, "bash", "-uo", "pipefail", "-s"], script);
}

function must<Result extends { status: number | null; stdout: string; stderr: string }>(result: Result, what: string) {
  if (result.status !== 0)
    throw new Error(`${what} failed: ${result.stdout.slice(-2_000)}${result.stderr.slice(-2_000)}`);
  return result;
}

function send(command: string, archive: string) {
  return must(exec(SOURCE, `${MOVE} ${command} >/pipe/${archive}`), command);
}

function bytes(archive: string) {
  return Number(must(exec(SOURCE, `stat -c %s /pipe/${archive}`), "archive size").stdout.trim());
}

function names(archive: string) {
  return must(exec(SOURCE, `tar --list --file /pipe/${archive}`), "archive list").stdout.split("\n");
}

const MACHINE_STATE = z.object({
  files: z.record(z.string(), z.json()).transform((files) => new Map(Object.entries(files))),
  links: z.array(z.array(z.string())),
});
type MachineFiles = z.infer<typeof MACHINE_STATE>["files"];

function state(container: string) {
  const output = must(docker(["exec", "-i", container, "python3", "-"], STATE), "state").stdout;
  return MACHINE_STATE.parse(JSON.parse(output));
}

function differences(before: MachineFiles, after: MachineFiles) {
  return [...new Set([...before.keys(), ...after.keys()])]
    .map((path) => ({ path, source: before.get(path), target: after.get(path) }))
    .filter(({ source, target }) => JSON.stringify(source) !== JSON.stringify(target));
}

function refused(name: string, script: string, message: string) {
  const result = exec(TARGET, script);
  check(name, result.status !== 0 && result.stderr.includes(message), result);
}

const HOME_IS_NEW = `[ ! -e /home/user/work ] && [ ! -e /home/user/.config/OpenBot ] && [ ! -e /var/lib/openbot-move-import ] && [ ! -e /var/lib/openbot-move-live ]`;

let failure: unknown;
try {
  must(
    docker(
      ["build", "--tag", IMAGE, "-"],
      `FROM ubuntu:24.04
RUN apt-get update && apt-get install -y --no-install-recommends python3 cron acl attr procps && rm -rf /var/lib/apt/lists/*
RUN (userdel --remove ubuntu || true) && useradd --create-home --shell /bin/bash --uid 1000 user
`,
    ),
    "image build",
  );
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "systemctl"), SYSTEMCTL);
  writeFileSync(join(OUT, "program.py"), PROGRAM);
  must(docker(["volume", "create", VOLUME]), "volume");
  for (const container of [SOURCE, TARGET]) {
    must(
      docker(["run", "-d", "--init", "--name", container, "-v", `${VOLUME}:/pipe`, IMAGE, "sleep", "infinity"]),
      "container start",
    );
    must(exec(container, "mkdir -p /e2e"), "work folder");
    must(docker(["cp", HOSTING, `${container}:/e2e/hosting`]), "copy hosting");
    for (const name of ["systemctl", "program.py"])
      must(docker(["cp", join(OUT, name), `${container}:/e2e/${name}`]), `copy ${name}`);
    must(exec(container, MACHINE), "machine setup");
  }
  must(exec(SOURCE, FIXTURE), "server data");
  must(
    docker([
      "exec",
      "-d",
      "--user",
      "user",
      SOURCE,
      "bash",
      "-c",
      "exec python3 /e2e/program.py 2>/home/user/work/program.log",
    ]),
    "program start",
  );

  send("export-live 1", "first.tar");
  check(
    "a live copy does not stop a program of the server",
    exec(SOURCE, "pgrep -u user -f program.py && ! grep -q 'stop openbot.service' /e2e/systemctl.log").status === 0,
  );
  must(exec(TARGET, "head -c 30000000 /pipe/first.tar >/pipe/short.tar"), "short archive");
  refused(
    "a live copy that did not arrive completely is refused",
    `${MOVE} import-live /pipe/short.tar`,
    "was not restored",
  );
  refused(
    "a target does not remove a live copy while an import still writes it",
    `flock /run/openbot-move-import.lock ${MOVE} discard "$(hostname)"`,
    "still writes",
  );
  must(exec(TARGET, `${MOVE} discard "$(hostname)" && ${HOME_IS_NEW}`), "discard of a short live copy");
  must(exec(TARGET, `${MOVE} import-live /pipe/first.tar`), "import of the first live copy");
  must(docker(["exec", "--user", "user", SOURCE, "bash", "-c", CHANGES]), "changes of the customer");
  send("export-live 2", "second.tar");
  const second = names("second.tar");
  check(
    "the second live copy has the changed files and not the files that are the same",
    second.includes("./home/user/work/change/content") && !second.includes("./home/user/work/same/large.bin"),
    second.length,
  );
  refused(
    "a target with a live copy refuses a complete archive of another export",
    `tar --create --file /pipe/other.tar --directory / ./etc/hostname; ${MOVE} import /pipe/other.tar`,
    "no manifest",
  );
  refused("a target refuses the same live copy again", `${MOVE} import-live /pipe/first.tar`, "does not continue");
  refused("a target with a live copy does not start", `${MOVE} start`, "no complete import");
  must(exec(TARGET, `${MOVE} import-live /pipe/second.tar`), "import of the second live copy");
  must(
    docker([
      "exec",
      "--user",
      "user",
      SOURCE,
      "bash",
      "-c",
      "cd ~/work; echo last >>change/content; rm same/1; mv renamed rename",
    ]),
    "last changes of the customer",
  );

  send("export-rest", "rest.tar");
  const rest = names("rest.tar");
  const first = bytes("first.tar");
  check("the last copy is small", bytes("rest.tar") < first / 2 && !rest.includes("./home/user/work/same/large.bin"), {
    first,
    second: bytes("second.tar"),
    rest: bytes("rest.tar"),
  });
  const source = state(SOURCE);
  must(exec(TARGET, `${MOVE} import /pipe/rest.tar`), "import of the rest");
  const target = state(TARGET);
  const different = differences(source.files, target.files);
  check("each file, folder and link on the target is the one of the source", different.length === 0, {
    count: different.length,
    first: different.slice(0, 20),
  });
  check("the hard links are the same", JSON.stringify(source.links) === JSON.stringify(target.links), {
    source: source.links,
    target: target.links,
  });
  const databases = exec(
    TARGET,
    `for db in .config/OpenBot/openbot.db OpenBot/Shared/Data/agent-data.db; do
runuser -u user -- python3 -c 'import sqlite3, sys; print(sqlite3.connect("/home/user/" + sys.argv[1]).execute("PRAGMA integrity_check").fetchone()[0])' "$db"; done`,
  );
  check("the databases are complete", databases.stdout === "ok\nok\n", databases);
  const imported = must(exec(TARGET, "cat /var/lib/openbot-move-import"), "import state").stdout;
  const members = /^report_members=(\d+) (\d+)$/mu.exec(imported);
  check("the report finds each file on the target", members !== null && members[1] === members[2], imported);
  check("the import is ready for the start", imported.startsWith("imported\n"), imported);
  check(
    "the target has the crontab and keeps no list of the live copy",
    exec(TARGET, "crontab -u user -l | grep -q '5 4' && [ ! -e /var/lib/openbot-move-live ]").status === 0,
  );
  refused("a rest is used one time only", `${MOVE} import /pipe/rest.tar`, "did not get to its start");
  check(
    "a rest is made one time only for a live copy",
    exec(SOURCE, `${MOVE} export-rest >/dev/null`).stderr.includes("no complete live copy"),
  );

  must(
    exec(
      TARGET,
      `sum=$(sha256sum /home/user/.config/OpenBot/openbot.db | cut -d' ' -f1)
sed -i "s/^database=.*/database=$sum/" /var/lib/openbot-move-import
${MOVE} discard "$(hostname)" && ${HOME_IS_NEW}`,
    ),
    "discard of the import",
  );
  refused("a new target refuses a rest with no live copy", `${MOVE} import /pipe/rest.tar`, "does not continue");
  refused("a new target refuses a second live copy", `${MOVE} import-live /pipe/second.tar`, "copy before this one");
  must(
    exec(TARGET, `${MOVE} import-live /pipe/first.tar && ${MOVE} discard "$(hostname)" && ${HOME_IS_NEW}`),
    "discard of a live copy",
  );
  send("export -", "complete.tar");
  must(exec(TARGET, `${MOVE} import /pipe/complete.tar`), "complete import after a discarded live copy");
  const complete = differences(state(SOURCE).files, state(TARGET).files);
  check("a complete copy still works after a discarded live copy", complete.length === 0, complete.slice(0, 20));
} catch (error) {
  failure = error;
  logger.error("The test did not complete.", toLogValue(error));
} finally {
  if (!process.argv.includes("--keep")) {
    docker(["rm", "-f", SOURCE, TARGET]);
    docker(["volume", "rm", VOLUME]);
  }
}
const passed = failure === undefined && checks.length > 0 && checks.every((entry) => entry.passed);
writeFileSync(join(OUT, "report.json"), `${JSON.stringify({ passed, checks }, null, 2)}\n`);
for (const entry of checks) logger.info(`${entry.passed ? "ok" : "FAILED"}: ${entry.name}`);
logger.info(`Report: ${join(OUT, "report.json")}`);
if (!passed) process.exitCode = 1;
