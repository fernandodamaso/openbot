import {
  chatChartSyncGroup,
  chatChartViewSpec,
  parseChatChart,
  parseComparableTableNumber,
  parseInlineSparkline,
  parseStreamingChatChart,
} from "@openbot/contracts/chat-chart";
import { parseDashboardStats, parseStreamingDashboardStats } from "@openbot/contracts/ipc";
import { MarkdownMessageText } from "@openbot/ui/features/conversation/MarkdownMessageText";
import { fireEvent, render, screen } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { ChatChartProvider } from "./chat-chart";

describe("native interactive chat charts, stats, and tables", () => {
  it("parses dashboard stats with optional trend sparklines and streaming lines", () => {
    const source = [
      "$142.8K | Monthly revenue | +18% | good | 98, 106, 114, 142.8",
      "184 ms | Latency | +22 ms | bad | 145, 162, 184",
      "99.9% | Uptime | steady | 99.8, 99.9, 99.9",
    ].join("\n");
    const tiles = parseDashboardStats(source);
    expect(tiles).toHaveLength(3);
    expect(tiles[0]?.tone).toBe("good");
    expect(tiles[0]?.trend).toEqual([98, 106, 114, 142.8]);
    expect(tiles[1]?.tone).toBe("bad");
    expect(tiles[2]?.tone).toBeUndefined();
    expect(tiles[2]?.trend).toEqual([99.8, 99.9, 99.9]);

    const partial = parseStreamingDashboardStats(`${source}\n50% | Partial`);
    expect(partial).toHaveLength(3);
  });

  it("parses streaming charts, sync groups, views, and inline sparklines", () => {
    const partialChart = [
      "type: line",
      "title: Daily orders",
      "sync: ops",
      "day,Orders",
      "2026-12-01,64",
      "2026-12-02,72",
      "2026-12-03,8",
    ].join("\n");
    const streamed = parseStreamingChatChart(partialChart);
    expect(streamed).not.toBeNull();
    expect(streamed?.rows).toHaveLength(2);
    expect(streamed?.sync).toBe("ops");

    const sliced = parseChatChart(
      [
        "type: bar",
        "title: ARR scenarios",
        "views: true",
        "scenario,Quarter,ARR",
        "Base,Q1,100",
        "Base,Q2,120",
        "Optimistic,Q1,115",
        "Optimistic,Q2,150",
      ].join("\n"),
    );
    expect(sliced?.views).toHaveLength(2);
    expect(sliced?.views?.[0]?.label).toBe("Base");
    expect(sliced?.views?.[1]?.label).toBe("Optimistic");
    expect(sliced?.columns).toEqual(["Quarter", "ARR"]);
    expect(sliced?.rows).toEqual([
      ["Q1", 100],
      ["Q2", 120],
    ]);

    expect(parseInlineSparkline("spark: 10, 20, 30")).toEqual({ variant: "line", values: [10, 20, 30] });
    expect(parseInlineSparkline("sparkline: [$10, $15, $22]")).toEqual({ variant: "line", values: [10, 15, 22] });
    expect(parseInlineSparkline("sparkbar: 10%, 20%, 30%, 40%")).toEqual({ variant: "bar", values: [10, 20, 30, 40] });
    expect(parseInlineSparkline("spark: 1, 2")).toBeNull();

    const aliasViews = parseChatChart(
      [
        "type: line",
        "title: Growth",
        "scenarios: true",
        "forecastAfter: Feb",
        "scenario,Month,Users",
        "Base,Jan,10",
        "Base,Feb,20",
        "Base,Mar,30",
        "High,Jan,12",
        "High,Feb,25",
        "High,Mar,40",
      ].join("\n"),
    );
    expect(aliasViews?.views).toHaveLength(2);
    expect(aliasViews?.views?.[0]?.forecastAfter).toBe(1);
    expect(aliasViews?.views?.[1]?.forecastAfter).toBe(1);

    const trailingViews = parseChatChart(
      [
        "type: line",
        "scenario,Quarter,Revenue",
        "Base,Q1,200",
        "Base,Q2,230",
        "Optimistic,Q1,240",
        "Optimistic,Q2,290",
        "views: true",
      ].join("\n"),
    );
    expect(trailingViews?.views).toHaveLength(2);
    expect(trailingViews?.views?.[0]?.label).toBe("Base");
    expect(trailingViews?.views?.[1]?.label).toBe("Optimistic");

    const typelessViews = parseChatChart(
      [
        "views: true",
        "scenario,Quarter,ARR",
        "Base,Q1,1.35",
        "Base,Q2,1.52",
        "Optimistic,Q1,1.42",
        "Optimistic,Q2,1.68",
      ].join("\n"),
    );
    expect(typelessViews?.type).toBe("bar");
    expect(typelessViews?.views).toHaveLength(2);

    const waterfallViews = parseChatChart(
      [
        "type: bar",
        "variant: waterfall",
        "views: true",
        "scenario,Item,Change,Balance",
        "Base,Start,,100",
        "Base,Sales,40,",
        "Base,End,,140",
        "High,Start,,200",
        "High,Sales,90,",
        "High,End,,290",
      ].join("\n"),
    );
    expect(waterfallViews?.views?.[0]?.plot?.kind).toBe("waterfall");
    expect(waterfallViews?.views?.[1]?.plot?.kind).toBe("waterfall");
    if (waterfallViews?.views?.[1]?.plot?.kind === "waterfall") {
      expect(waterfallViews.views[1].plot.intervals[0]?.to).toBe(200);
    }

    const bracketStats = parseDashboardStats("99% | SLA | steady | good | trend: [98%, 99%, 99.5%]");
    expect(bracketStats[0]?.trend).toEqual([98, 99, 99.5]);

    const colonRows = parseChatChart(["type: bar", "Item,Count", "View: Home,120", "Type: B,20"].join("\n"));
    expect(colonRows?.rows).toEqual([
      ["View: Home", 120],
      ["Type: B", 20],
    ]);

    expect(chatChartSyncGroup("type: line\nsync: ops\nday,V\n2026-01-01,1")).toBe("ops");
    expect(chatChartSyncGroup("type: line\nday,V\n2026-01-01,1\nsync: ops")).toBe("ops");
    expect(parseComparableTableNumber("-$1,250.50")).toBe(-1250.5);
    expect(parseComparableTableNumber("spark: 10, 20, 30")).toBe(30);
    if (sliced) {
      expect(sliced.viewColumn).toBe("scenario");
      expect(chatChartViewSpec(sliced, 1).rows).toEqual([
        ["Q1", 115],
        ["Q2", 150],
      ]);
    }
  });

  it("renders stats blocks, paired chart rows, chart table tab, and sortable filterable data tables", async () => {
    const onQuote = vi.fn();
    const body = [
      "```stats\n$42K | MRR | +12% | good | 30, 35, 42\n```",
      "```chart\ntype: line\ntitle: Revenue\nday,USD\n2026-12-01,10\n2026-12-02,20\n```",
      "```chart\ntype: bar\ntitle: Latency\nday,ms\n2026-12-01,100\n2026-12-02,120\n```",
      [
        "| Service | RPS | Trend |",
        "| --- | ---: | --- |",
        "| Checkout | 1400 | spark: 10, 12, 14 |",
        "| Search | 4800 | spark: 40, 44, 48 |",
        "| Auth | 2900 | spark: 26, 28, 29 |",
        "| Billing | 640 | spark: 72, 68, 64 |",
        "| Webhooks | 1890 | spark: 12, 16, 19 |",
        "| Sync | 3120 | spark: 28, 30, 31 |",
      ].join("\n"),
    ].join("\n\n");

    const { getAllByRole } = render(() => (
      <ChatChartProvider>
        <MarkdownMessageText
          body={body}
          agentReply
          agents={[]}
          onSelectAgent={vi.fn()}
          onOpenLink={vi.fn()}
          onQuote={onQuote}
        />
      </ChatChartProvider>
    ));

    expect(screen.getByText("$42K")).toBeTruthy();
    expect(screen.getByText("MRR")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /MRR/u }));
    expect(onQuote).toHaveBeenCalledWith("MRR: $42K (+12%)");

    const tableTabs = getAllByRole("tab", { name: "Table" });
    expect(tableTabs).toHaveLength(2);
    const firstTableTab = tableTabs[0];
    if (firstTableTab) fireEvent.click(firstTableTab);
    expect(screen.getAllByText("2026-12-01").length).toBeGreaterThanOrEqual(1);

    const filterInput = screen.getByPlaceholderText("Filter rows…");
    fireEvent.input(filterInput, { target: { value: "Search" } });
    expect(await screen.findByText("1 of 6")).toBeTruthy();
    fireEvent.input(filterInput, { target: { value: "" } });

    const rpsSort = screen.getByRole("button", { name: /RPS/u });
    fireEvent.click(rpsSort);
    await screen.findByText("Billing");
    const rows = screen.getAllByRole("row");
    const serviceRow = rows.find((row) => row.textContent?.includes("Billing"));
    const searchRow = rows.find((row) => row.textContent?.includes("Search"));
    expect(serviceRow).toBeTruthy();
    expect(searchRow).toBeTruthy();
    if (serviceRow && searchRow) {
      expect(rows.indexOf(serviceRow)).toBeLessThan(rows.indexOf(searchRow));
    }
  });
});
