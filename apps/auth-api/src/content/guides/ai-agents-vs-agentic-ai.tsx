import { Link } from "@tanstack/solid-router";
import { EXTERNAL_LINK_REL, OPENBOT_LINKS } from "../../lib/landing-links";

export function AIAgentsVsAgenticAI() {
  return (
    <>
      <p>
        <strong>An AI agent is one worker. Agentic AI is the whole system that gets a goal done.</strong> An AI agent is
        a program that uses an AI model and tools to do a job. Agentic AI is AI that plans the steps, acts, checks the
        result and changes course until it reaches a goal, often with several AI agents working together.
      </p>

      <p>
        The two terms overlap, and companies do not all use them in the same way. This guide compares them in one table,
        follows the same job through a chatbot, an AI agent and an agentic system, and shows where the definitions
        disagree.
      </p>

      <h2>Agentic AI vs AI agents: the differences in one table</h2>

      <table>
        <thead>
          <tr>
            <th>Question</th>
            <th>AI agent</th>
            <th>Agentic AI</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>What is it?</td>
            <td>One program with a role, instructions and tools.</td>
            <td>A system, or a way of working, that pursues a goal over many steps.</td>
          </tr>
          <tr>
            <td>How big is the job?</td>
            <td>One task, such as checking prices.</td>
            <td>A whole process, such as checking prices, reviewing them and preparing a report.</td>
          </tr>
          <tr>
            <td>How many agents?</td>
            <td>One.</td>
            <td>Often several, but one capable agent can also work in an agentic way.</td>
          </tr>
          <tr>
            <td>Who decides the next step?</td>
            <td>The agent, inside its own task.</td>
            <td>The system: it splits the goal, assigns the parts and reacts to the results.</td>
          </tr>
          <tr>
            <td>What can go wrong?</td>
            <td>A wrong fact or a missed step in one task.</td>
            <td>The same mistakes, plus errors that pass from one agent to the next.</td>
          </tr>
          <tr>
            <td>What should you check?</td>
            <td>The result and its sources.</td>
            <td>Each handoff, and the points where a person approves the work.</td>
          </tr>
        </tbody>
      </table>

      <h2>One job, three ways: chatbot, AI agent and agentic AI</h2>

      <p>Suppose you want a report every Monday on the prices of three competitors.</p>

      <h3>With a chatbot</h3>
      <p>
        You open the three pricing pages, paste the text and ask for a summary. You get an answer, and you copy it into
        your report. Next Monday you do it all again.
      </p>

      <h3>With an AI agent</h3>
      <p>
        You give one agent the job: “Read these three pricing pages and save a table with each price and a link.” The
        agent opens the pages, fills in the table and saves the file. You start the job and you check the result.
      </p>

      <h3>With agentic AI</h3>
      <p>
        You give the system the goal. One agent collects the prices. When a page has moved, it looks for the new one. A
        second agent compares the table with the source pages and sends mistakes back. A third writes the report and
        waits for your approval. The process starts by itself each Monday.
      </p>

      <p>
        The AI agents are the three workers. Agentic AI is what happens when they plan, hand work over and correct it to
        reach your goal.
      </p>

      <h2>Why the definitions do not agree</h2>

      <p>There is no single official definition. These four sources show how much the meaning changes:</p>

      <ul>
        <li>
          <strong>Google Cloud</strong> treats agents as parts: “
          <a href={OPENBOT_LINKS.googleAgenticAI} target="_blank" rel={EXTERNAL_LINK_REL}>
            AI agents are the building blocks of agentic AI
          </a>
          .”
        </li>
        <li>
          <strong>IBM</strong> calls agentic AI a system that can{" "}
          <a href={OPENBOT_LINKS.ibmAgenticAI} target="_blank" rel={EXTERNAL_LINK_REL}>
            “accomplish a specific goal with limited supervision”
          </a>{" "}
          and says that it consists of AI agents.
        </li>
        <li>
          <strong>A 2025 research review</strong> goes further. It links agentic AI to{" "}
          <a href={OPENBOT_LINKS.agenticAITaxonomyPaper} target="_blank" rel={EXTERNAL_LINK_REL}>
            several agents that work together
          </a>
          , and AI agents to single, task-specific automation.
        </li>
        <li>
          <strong>Anthropic</strong> uses “agentic systems” as the wide term. It covers{" "}
          <a href={OPENBOT_LINKS.anthropicAgents} target="_blank" rel={EXTERNAL_LINK_REL}>
            both fixed workflows and agents
          </a>{" "}
          that choose their own steps.
        </li>
      </ul>

      <p>
        Most of them agree on one point: the agent is the smaller unit, and “agentic” describes something wider. When a
        product uses either word, ask what it does without you, not which word is on the page.
      </p>

      <h2>Is every AI agent agentic?</h2>

      <p>
        Not to the same degree. An agent that reads one page, fills in one form and stops is close to a normal script.
        An agent that notices a missing fact, finds another source and tells you what it could not confirm is much more
        agentic. These four questions help you place a tool on that scale:
      </p>

      <ol>
        <li>Can it split a goal into steps, or do you have to write each step?</li>
        <li>Can it use tools, such as a browser and files, or does it only write text?</li>
        <li>Does it change its plan when a step fails?</li>
        <li>Does it check its own work before it says that the job is done?</li>
      </ol>

      <h2>Which one do you need?</h2>

      <ul>
        <li>
          <strong>A chatbot</strong> is enough for a quick question or a short rewrite.
        </li>
        <li>
          <strong>One AI agent</strong> fits a clear task that you repeat, with a result that you can check in a few
          minutes.
        </li>
        <li>
          <strong>An agentic setup with several agents</strong> fits a longer process with different roles, for example
          research, writing and review.
        </li>
      </ul>

      <p>
        Start with one agent. More agents mean more handoffs to check, and they do not make the answer better by
        themselves. Add the second agent when a separate review or a different skill helps the result.
      </p>

      <h2>AI agents and agentic AI in OpenBot</h2>

      <p>
        In OpenBot, an AI agent is something you create. It has a name, instructions, a conversation and a workspace for
        its files. It runs with a provider that you connect, such as Codex or Claude Code.
      </p>

      <p>
        The agentic part is how those agents work. They can use a browser and files, message each other, and hand over a
        draft for review. A workflow can run the steps on a schedule and wait at an approval step for your decision. The{" "}
        <Link to="/guides/$slug" params={{ slug: "ai-agent-workflows" }}>
          AI agent workflows guide
        </Link>{" "}
        has twelve processes to copy, and the{" "}
        <Link to="/guides/$slug" params={{ slug: "ai-agent-tutorial" }}>
          AI agent tutorial
        </Link>{" "}
        shows how to build a first agent.
      </p>

      <p>
        The agent's workspace and conversation stay on the computer that runs OpenBot. The provider that you connect
        still receives the prompts it needs to do the work, and the browser and other tools can use the network.
      </p>

      <h2>Frequently asked questions</h2>

      <h3>What is the difference between AI agents and agentic AI?</h3>
      <p>
        An AI agent is a single program that does a job with an AI model and tools. Agentic AI is the wider system or
        behavior: planning, acting and correcting over many steps to reach a goal, often with several agents.
      </p>

      <h3>Are AI agents and agentic AI the same?</h3>
      <p>
        No, but many people use the terms for the same thing. An AI agent can be a part of an agentic AI system, and one
        agent can also be agentic when it plans and corrects its own work.
      </p>

      <h3>What is the difference between agentic AI and generative AI?</h3>
      <p>
        Generative AI makes content, such as text, pictures or code, when you ask for it. Agentic AI uses a generative
        model to decide on steps and carry them out with tools. The{" "}
        <Link to="/guides/$slug" params={{ slug: "agentic-ai-definition" }}>
          agentic AI definition
        </Link>{" "}
        compares it with a chatbot in more detail.
      </p>

      <h3>Does agentic AI need more than one agent?</h3>
      <p>
        It depends on the definition. Some sources require several agents that work together. In practice, one agent
        that plans, uses tools and checks its result already works in an agentic way.
      </p>

      <h3>Is agentic AI better than an AI agent?</h3>
      <p>
        No. A larger system can take on a longer job, but it also has more places where an error can start. Use the
        smallest setup that gives you a result you can check. If the basics are new to you, start with{" "}
        <Link to="/guides/$slug" params={{ slug: "what-are-ai-agents" }}>
          what AI agents are
        </Link>
        .
      </p>
    </>
  );
}
