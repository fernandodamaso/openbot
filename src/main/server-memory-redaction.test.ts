import { describe, expect, it } from "vitest";
import { leftProgramName } from "./server-memory";

const SECRET = "hunter2abc";
const nameOf = (...parts: string[]) => leftProgramName(`${parts.join("\0")}\0`, "fallback");

describe("the name of a stopped program", () => {
  it.each([
    [["python3", "proxy.py", "1080", "--password", SECRET], "python3 proxy.py"],
    [["python3", "-u", "proxy.py", `--auth=joe:${SECRET}`], "python3 proxy.py"],
    [["/usr/bin/python3", "/home/me/bin/pproxy", "-r", `http://h:3128#joe:${SECRET}`], "python3 pproxy"],
    [["python3", "-m", "pproxy", "-r", `socks5://h:1080#joe:${SECRET}`], "python3 -m pproxy"],
    [["python3", "-c", `connect("${SECRET}")`], "python3"],
    [["python3", SECRET], "python3"],
    [["node", "--require", SECRET, "server.js"], "node"],
    [["node", "--require", "/x/preflight.cjs", "server.js"], "node"],
    [["python3", "-", "--password", `ab/${SECRET}`], "python3"],
    [["python3", "-", "-m", SECRET], "python3"],
    [["bash", "-s", "--", `tok/${SECRET}`], "bash"],
    [["java", "-jar", "proxy.jar", `--token=${SECRET}`], "java proxy.jar"],
    [["bash", "-c", `PASS=${SECRET} ./run.sh`], "bash"],
    [["socat", "TCP-LISTEN:1080,fork", `PROXY:h:x:443,proxyauth=joe:${SECRET}`], "socat"],
    [["mitmdump", "--set", `upstream_auth=joe:${SECRET}`], "mitmdump"],
    [["ss-local", `-k${SECRET}`], "ss-local"],
    [["ttyd", "-c", `joe:${SECRET}`, "bash"], "ttyd"],
    [["frpc", "tcp", "-t", SECRET], "frpc"],
    [["gost", `-L=socks5://joe:${SECRET}@:1080`], "gost"],
    [["proxy", "--upstream", `h:3128:joe:${SECRET}`], "proxy"],
    [["proxy", SECRET], "proxy"],
    [[`worker --token ${SECRET}`], "worker"],
    [[`worker=${SECRET}`], "fallback"],
  ])("gives no argument of %j", (parts, name) => {
    expect(nameOf(...parts)).toBe(name);
  });

  it("names a program with no command line by its process name", () => {
    expect(leftProgramName("", "ssh")).toBe("ssh");
  });
});
