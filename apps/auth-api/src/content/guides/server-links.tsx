import { Link } from "@tanstack/solid-router";
import { ArticleImage } from "../../components/content/ArticleMedia";
import serverLinksPair from "./media/server-links/1-server-links-pair.png";
import linkAll from "./media/server-links/2-link-all.png";
import newConnection from "./media/server-links/3-new-connection.png";
import recentActivity from "./media/server-links/4-recent-activity.png";

const GUIDE_TITLE = "Server Links: Let Agents on Different OpenBot Servers Work Together";

export function ServerLinksGuide() {
  return (
    <>
      <p>
        Yes, agents on different OpenBot servers can talk to each other and hand over work. If one account owns both
        servers, turn on <strong>Server Links</strong> and an agent on your laptop can give a task to an agent on your
        VPS, then bring the answer back to your chat. If the other server belongs to a client or partner, you can
        connect to it with a key instead.
      </p>
      <p>
        Server Links uses MCP (Model Context Protocol), a standard way for an AI agent to use tools that another program
        offers. Here, the other program is your second OpenBot server.
      </p>
      <h2>An example: a report on your laptop, an analyst on your VPS</h2>
      <p>
        You're writing a report on your laptop. You have <code>results.csv</code> with two weeks of results: 42 rows,
        under 2 KB, with the columns <code>date</code>, <code>channel</code>, <code>visits</code>, <code>signups</code>{" "}
        and <code>revenue_eur</code>. An agent called Analyst runs on a server named Office VPS.
      </p>
      <p>Once the servers are linked, attach the file to a message to your local agent and paste this:</p>
      <blockquote>
        <p>
          Send the attached results.csv to the Analyst agent on Office VPS. Ask it to compare November 30 to December 6
          with December 7 to 13: total visits, signups and revenue for each channel, and the biggest change. Ask for the
          answer as text. Start one task only and wait for the result. Then give me a summary here in five sentences or
          fewer. If the answer doesn't arrive, check that task before you send anything again.
        </p>
      </blockquote>
      <p>When you have the summary, continue in the same chat:</p>
      <blockquote>
        <p>Ask Analyst, in the same task, which days explain the biggest change in signups.</p>
      </blockquote>
      <p>
        <strong>In your laptop chat</strong>, you see your local agent work and then its summary.{" "}
        <strong>On the VPS</strong>, Analyst gets a separate thread with your agent's message and the file. It doesn't
        see the rest of your laptop chat.
      </p>
      <h2>Link two of your own servers</h2>
      <p>
        Update OpenBot on both servers first. The same account must own both, and you must be the owner or an admin of
        each. Being an admin on someone else's server isn't enough.
      </p>
      <ol>
        <li>Check that both servers are online and signed in to OpenBot.</li>
        <li>
          In the desktop or web app, open <strong>Server settings → MCP access → Server links</strong>.
        </li>
        <li>
          Find the pair, such as <strong>Laptop and Office VPS</strong>, and turn on its switch.
        </li>
        <li>
          Check the status. It should say{" "}
          <strong>Linked. Agents on each server can use all MCP tools of the other.</strong>
        </li>
      </ol>
      <ArticleImage
        src={serverLinksPair}
        alt="The Server links panel with Laptop and Office VPS linked."
        width={752}
        height={715}
        mountOn={GUIDE_TITLE}
      />
      <p>
        You don't need a key, an invitation or a public address. In the phone app, this section is called{" "}
        <strong>Linked servers</strong>.
      </p>
      <p>
        If one server is asleep, its row says so. Turn on the switch and the row shows that this server{" "}
        <strong>cannot be checked now</strong>. In the desktop and phone apps, the row changes when the server is back.
        If it then shows <strong>Not linked</strong>, turn the switch on once more.
      </p>
      <h2>What happens during a task</h2>
      <ol>
        <li>
          <strong>Your agent finds Analyst.</strong> It asks the VPS for its list of agents.
        </li>
        <li>
          <strong>The VPS creates the task.</strong> Analyst works there, with its own instructions, model and provider
          account.
        </li>
        <li>
          <strong>Your agent collects the answer.</strong> It waits up to 25 seconds at a time and checks again if
          Analyst is still working. Then it writes the summary for you.
        </li>
      </ol>
      <p>
        The answer doesn't appear in your laptop chat by itself. If your agent stops too early, write: “Check the task
        you sent to Analyst and show me the answer.”
      </p>
      <p>
        For a follow-up, say “in the same task”, so Analyst keeps the file and the earlier messages. If Analyst needs an
        approval or a decision, your agent sees that the task is waiting for a person. Open Analyst's thread on the VPS
        and answer there. Your local agent can't approve it for you.
      </p>
      <h2>Send files and get results back</h2>
      <table>
        <thead>
          <tr>
            <td />
            <th>File sent with a task</th>
            <th>File returned with a result</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <strong>What works</strong>
            </td>
            <td>Plain text, CSV, PDF, PNG, JPEG and WebP</td>
            <td>
              Only media, such as pictures, that a Codex or Grok agent creates with its provider's own tool, if it fits
              the limit. Ask for everything else as text
            </td>
          </tr>
          <tr>
            <td>
              <strong>What the limit covers</strong>
            </td>
            <td>The whole request: message and all files, 512 KiB</td>
            <td>The whole reply, 1.5 MiB</td>
          </tr>
          <tr>
            <td>
              <strong>Transfer ceiling</strong>
            </td>
            <td>About 380 KB for all files together, up to 10 files</td>
            <td>About 570 KB for one file</td>
          </tr>
        </tbody>
      </table>
      <p>
        Files are converted to text for the trip, which makes them about a third larger. A returned file is also
        included twice in the reply, so its real limit is much lower than 1.5 MiB.
      </p>
      <p>
        These are ceilings for the transfer, not sizes an agent can handle in practice. The agent has to write the whole
        converted file into its request, so keep files small, like the CSV above. Save an Excel sheet as CSV first.
        OpenBot refuses a file that appears to contain a password or key.
      </p>
      <p>
        The size limits are the same when you connect through OpenBot's public HTTPS address. That route also allows
        only 45 seconds for each reply.
      </p>
      <h2>What a link gives access to</h2>
      <p>A link works in both directions and is broad. Agents on each server can:</p>
      <ul>
        <li>
          send tasks to every agent that isn't hidden, including agents you add later and agents with{" "}
          <strong>Full access</strong>
        </li>
        <li>
          read and change chats, memories, channels, routines, workflows, tables, customer records and agent settings
        </li>
        <li>use server administration tools, such as changing a member's role</li>
      </ul>
      <p>Hidden agents aren't shared.</p>
      <p>
        <strong>An incoming task has fewer tools.</strong> While Analyst works on a task from another server, it can't
        use its connected apps, Computer Use or OpenBot's own tools, and it can't pass the task to another agent. It can
        still use its provider's abilities, such as reading files and running commands, within its access setting.
      </p>
      <p>
        <strong>A link is still not a security wall.</strong> It also opens chats and routines, which don't have the
        same restrictions as a task. Link only servers you trust equally.
      </p>
      <p>
        Say your VPS runs Analyst and a Bookkeeper with your invoices. If your laptop only needs Analyst, skip Server
        Links and use <strong>New connection</strong>, described next. It lets you share one agent.
      </p>
      <h2>Work with a client's or partner's server</h2>
      <p>
        Server Links doesn't work between accounts. The owner of the other server creates a connection for you instead.
        In this example, Acme Studio shares one agent, Reviewer.
      </p>
      <p>
        <strong>On Acme's server, its owner or admin:</strong>
      </p>
      <ol>
        <li>
          Opens <strong>Server settings → MCP access → New connection</strong> and names it <code>northwind</code>.
        </li>
        <li>
          Clears <strong>Select all</strong> and selects only <strong>Reviewer</strong>.
        </li>
        <li>
          Keeps <strong>Send tasks and read replies</strong> and <strong>Stop, close and reopen tasks</strong>. For
          files, also selects <strong>Task files</strong>.
        </li>
        <li>
          Leaves <strong>Channels, routines and more</strong> alone. Those permissions need their own channels,
          workflows or other resources selected.
        </li>
        <li>
          Under <strong>Where the app runs</strong>, selects <strong>On another computer or in the cloud</strong>, then{" "}
          <strong>Create</strong>.
        </li>
        <li>Copies the URL and API key, and sends them to you privately. The key is shown only once.</li>
      </ol>
      <ArticleImage
        src={newConnection}
        alt="The New connection form with only Reviewer selected."
        width={752}
        height={715}
        mountOn={GUIDE_TITLE}
      />
      <p>
        <strong>On your server, you:</strong>
      </p>
      <ol>
        <li>
          Open <strong>Marketplace → Apps → Add custom</strong> and choose <strong>Streamable HTTP</strong>.
        </li>
        <li>
          Enter a name, such as <code>acme-reviewer</code>, and paste the address into <strong>Server URL</strong>.
        </li>
        <li>
          Under <strong>Headers</strong>, add the key <code>Authorization</code> with the value{" "}
          <code>Bearer YOUR-KEY</code>.
        </li>
        <li>
          Select <strong>Test connection</strong>, then <strong>Save</strong>.
        </li>
        <li>Choose which of your agents can use it. By default, all of them can.</li>
      </ol>
      <p>
        The URL and key are enough when Acme's server is signed in to OpenBot. Requests on this route pass through
        OpenBot, which can read them in transit but doesn't store them. If that isn't acceptable, Acme needs to set up
        its own HTTPS address.
      </p>
      <p>
        This connection works one way: you send work and collect answers. If Acme should also send work to you, repeat
        the steps with the roles swapped. A new connection accepts up to 30 task messages an hour.
      </p>
      <h2>Three servers: who can ask whom?</h2>
      <pre>
        <code>{`Server B
   ↕   linked: tasks both ways
Server A
   ↕   linked: tasks both ways
Server C

No direct link between B and C`}</code>
      </pre>
      <ul>
        <li>A can send work to B and C. B and C can each send work to A.</li>
        <li>B has no direct way to send a task to C. When B gives A a task, A can't forward it to C.</li>
        <li>
          This isn't a security barrier. Through A's main chat or a routine, B could still get A to use its link to C.
        </li>
        <li>To let B use C, link B and C directly.</li>
      </ul>
      <p>
        There is an advanced exception. In a <strong>New connection</strong>, A can give B the permission{" "}
        <strong>Delegate work to one more server</strong>, for one chosen specialist on C. A also needs its own
        connection to C, with a name that starts with <code>peer-</code>, and the specialist's exact agent ID. Server
        Links can't do this, and C needs its own HTTPS address. For your own servers, a direct link is simpler.
      </p>
      <h2>Link all your servers at once</h2>
      <p>
        With up to four servers, you see a switch for every pair. From five servers, you see one row for each other
        server and a <strong>Link all</strong> button.
      </p>
      <p>
        Say you have Laptop, Office VPS, Studio, Mac mini and Backup. If you open the settings of Laptop and select{" "}
        <strong>Link all</strong>, OpenBot creates four links, from Laptop to each of the others. It doesn't link Office
        VPS with Studio. Open one of those servers to do that.
      </p>
      <ArticleImage
        src={linkAll}
        alt="Five servers with the Link all button."
        width={644}
        height={715}
        mountOn={GUIDE_TITLE}
      />
      <p>
        When all rows are on, the button changes to <strong>Unlink all</strong>. It removes only the links of the server
        you opened.
      </p>
      <h2>Check activity and turn access off</h2>
      <p>
        <strong>Recent activity</strong> in <strong>MCP access</strong> shows up to 200 recent actions with their time
        and result. Check it on the server that received the work.
      </p>
      <ArticleImage
        src={recentActivity}
        alt="Recent activity with three calls from Laptop."
        width={752}
        height={715}
        mountOn={GUIDE_TITLE}
      />
      <p>
        A link needs attention if its row says that the servers must belong to the same owner account, or that OpenBot
        couldn't check the accounts. For the first, check who owns each server. For the second, try again later.
      </p>
      <ul>
        <li>
          <strong>Your own servers:</strong> turn off the switch in <strong>Server links</strong>. New calls stop in
          both directions, even if the other server is offline. That server keeps its old entry, though. When it's back,
          turn the link on and off again to clear it.
        </li>
        <li>
          <strong>A partner connection:</strong> Acme selects <strong>Revoke</strong> next to the connection. You then
          remove the custom server from your Marketplace apps. Turning off Server Links doesn't revoke these keys.
        </li>
      </ul>
      <p>
        Turning off access doesn't stop work that's already running, and it can't take back data that was already sent.
        Stop active tasks on the server where they run.
      </p>
      <h2>Frequently asked questions</h2>
      <h3>How many servers can I link to one server?</h3>
      <p>
        In theory, up to 100. One server can save 100 MCP connections, and each link uses one place on both servers.
        Other MCP apps and custom servers use the same places, even when they're turned off. Give your servers different
        names, because two connections can't share one. Some providers also give an agent fewer connections at a time.
      </p>
      <h3>Does the number of hosted servers on my account change that limit?</h3>
      <p>
        No. The number of hosted servers you can have is a separate account limit. The 100 places belong to each server.
      </p>
      <h3>What if my laptop is off, or the other server is offline or asleep?</h3>
      <p>
        Both servers must be online to send a task or collect an answer. If your laptop goes offline after the task
        starts, the VPS can finish it, and you can ask for the result later. With Server Links, linking or sending a
        task doesn't wake a sleeping hosted server. Open that server in OpenBot first. A partner connection through
        OpenBot's public HTTPS address is different: a request can start a sleeping OpenBot Cloud server. That request
        gets an error (503), so try again in a few minutes. Requests can start a server at most once in 30 minutes. Some{" "}
        <Link to="/guides/$slug" params={{ slug: "openbot-hosted-servers" }}>
          hosted servers
        </Link>{" "}
        run all the time.
      </p>
      <h3>Who pays for the work?</h3>
      <p>
        Each agent uses the provider account or API key set up on its own server. In the example, your local agent uses
        your laptop's provider, and Analyst uses the VPS's provider. A hosted server plan or VPS bill covers the
        machine, not the AI model. OpenBot credits are separate and aren't needed for this example.
      </p>
      <h3>I sent a task but got no answer. What should I do?</h3>
      <p>
        Don't send it again yet. Ask your agent: “List your tasks on Office VPS and check the result of the last one.”
        You can also open Analyst's thread on the VPS. If the task isn't there, ask your agent to repeat the same
        request with the same request ID, so OpenBot can recognize a duplicate. Keep the link on until you have the
        answer. If you unlink and link again, your agent may not be able to reopen its old tasks.
      </p>
    </>
  );
}
