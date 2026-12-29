import type { AppTextKey } from "@openbot/i18n";
import {
  ArrowDown,
  ArrowUp,
  Button,
  ChartArea,
  Combobox,
  CornerDownLeft,
  Dialog,
  FileText,
  Hash,
  IconButton,
  Input,
  Kbd,
  LayoutDashboard,
  Plus,
  Search,
} from "@openbot/ui";
import { createScrollFades } from "@openbot/ui/components/createScrollFades";
import { useText } from "@openbot/ui/text";
import { Dynamic } from "@solidjs/web";
import { createEffect, createMemo, createSignal, onCleanup, onSettled, Show } from "solid-js";
import { normalizedSearchText } from "../../components/global-search-text";
import {
  createOpenerFocus,
  DialogMotion,
  Highlighted,
  ResultHighlight,
  ResultsBody,
} from "../../components/SearchDialogParts";
import { VirtualListbox } from "../../components/VirtualListbox";
import { DashboardPageGlyph } from "./DashboardPageIcon";
import type { DashboardSearchResult } from "./dashboard-search";

const RESULT_HEIGHT = 36;
const SECTION_HEIGHT = 28;
const SPACED_SECTION_HEIGHT = 34;
const RESULT_KINDS = ["card", "tab", "page"] as const;
const CARD_ICON = { chart: ChartArea, stat: Hash, numbers: Hash, text: FileText } as const;
const SECTION_LABEL = {
  card: "dashboard.tabs.cards",
  tab: "dashboard.search.tabs",
  page: "dashboard.cardTabs.pages",
} as const satisfies Record<DashboardSearchResult["kind"], AppTextKey>;

interface ResultSection {
  kind: DashboardSearchResult["kind"];
  items: DashboardSearchResult[];
}

function sectionOf(value: DashboardSearchResult | ResultSection): ResultSection | undefined {
  return "items" in value ? value : undefined;
}

function resultOf(value: DashboardSearchResult | ResultSection): DashboardSearchResult | undefined {
  return "key" in value ? value : undefined;
}

export function DashboardSearchBar(props: { onSearch: () => void; onNewTab: () => void }) {
  const { t } = useText();
  return (
    <div class="sidebar-search-wrap dashboard-search-bar">
      <Button
        variant="ghost"
        class="search-field sidebar-search-trigger dashboard-search-field"
        aria-label={t("dashboard.search.label")}
        aria-haspopup="dialog"
        onClick={() => props.onSearch()}
      >
        <Search class="size-4" aria-hidden="true" />
        <span class="sidebar-search-placeholder">{t("common.search")}</span>
      </Button>
      <Button
        variant="ghost"
        class="sidebar-icon-button sidebar-new-button"
        aria-label={t("dashboard.cardTabs.new")}
        title={t("dashboard.cardTabs.new")}
        onClick={() => props.onNewTab()}
      >
        <Plus aria-hidden="true" />
      </Button>
    </div>
  );
}

export function DashboardSearchButton(props: { beside: boolean; onSearch: () => void }) {
  const { t } = useText();
  const beside = () => (props.beside ? "" : undefined);
  return (
    <IconButton
      variant="ghost"
      class="dashboard-search-button"
      data-beside-list={beside()}
      label={t("dashboard.search.label")}
      tooltip={t("dashboard.search.label")}
      aria-haspopup="dialog"
      onClick={() => props.onSearch()}
    >
      <Search aria-hidden="true" />
    </IconButton>
  );
}

function ResultRow(props: { result: DashboardSearchResult; query: string }) {
  const page = () => (props.result.kind === "page" ? props.result.page : undefined);
  const icon = () => (props.result.kind === "card" ? CARD_ICON[props.result.card.body.kind] : LayoutDashboard);
  const place = () => (props.result.kind === "card" ? props.result.place : "");
  return (
    <>
      <span class="global-search-icon" aria-hidden="true">
        <Show when={page()} fallback={<Dynamic component={icon()} />}>
          {(shown) => <DashboardPageGlyph icon={shown().icon} />}
        </Show>
      </span>
      <Combobox.ItemLabel class="global-search-result-title" dir="auto">
        <Highlighted text={props.result.label} query={props.query} />
      </Combobox.ItemLabel>
      <span class="global-search-result-detail" dir="auto">
        <Highlighted text={props.result.detail} query={props.query} />
      </span>
      <Show when={place()}>
        {(name) => (
          <span class="global-search-result-time" dir="auto">
            {name()}
          </span>
        )}
      </Show>
    </>
  );
}

export function DashboardSearch(props: {
  results: readonly DashboardSearchResult[];
  onOpenChange: (open: boolean) => void;
  onSelect: (result: DashboardSearchResult) => void;
}) {
  const { t, format } = useText();
  const [query, setQuery] = createSignal("");
  let input: HTMLInputElement | undefined;
  let dialog: HTMLDivElement | undefined;
  let list: HTMLElement | undefined;
  let scrollToKey: ((key: string) => void) | undefined;
  const opener = createOpenerFocus();
  const fades = createScrollFades();
  onCleanup(fades.stop);
  const wanted = createMemo(() => normalizedSearchText(query()));
  const sections = createMemo((): ResultSection[] => {
    const value = wanted();
    const found = value ? props.results.filter((result) => result.text.includes(value)) : props.results;
    return RESULT_KINDS.map((kind) => ({ kind, items: found.filter((result) => result.kind === kind) })).filter(
      (section) => section.items.length > 0,
    );
  });
  const flat = createMemo(() => sections().flatMap((section) => section.items));
  const firstKey = createMemo(() => flat()[0]?.key);
  onSettled(() => {
    requestAnimationFrame(() => input?.focus());
  });
  createEffect(wanted, () => {
    if (list) list.scrollTop = 0;
  });
  const choose = (result: DashboardSearchResult | null | undefined) => {
    if (!result) return;
    opener.leave();
    props.onOpenChange(false);
    props.onSelect(result);
  };
  const followActiveRow = (row: HTMLElement | undefined) => {
    if (row?.id) input?.setAttribute("aria-activedescendant", row.id);
    else input?.removeAttribute("aria-activedescendant");
  };
  return (
    <Dialog.Root open onOpenChange={props.onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay class="global-search-overlay" />
        <Dialog.Content
          ref={(element) => {
            dialog = element;
          }}
          class="global-search-dialog"
          aria-describedby={undefined}
          onKeyDown={(event: KeyboardEvent) => {
            if (event.key === "Escape") props.onOpenChange(false);
          }}
        >
          <DialogMotion dialog={() => dialog} keyboard={false} />
          <Dialog.Title class="sr-only">{t("dashboard.search.label")}</Dialog.Title>
          <Combobox.Root<DashboardSearchResult, ResultSection>
            options={sections()}
            optionGroupChildren="items"
            open={true}
            modal={false}
            triggerMode="input"
            closeOnSelection={false}
            shouldFocusWrap={true}
            allowsEmptyCollection={true}
            noResetInputOnBlur={true}
            onInputChange={setQuery}
            defaultFilter={() => true}
            optionValue={(result) => result.key}
            optionTextValue={(result) => result.text}
            optionLabel={(result) => result.label}
            onChange={choose}
            virtualized={true}
          >
            <Combobox.Control class="global-search-control">
              <Search aria-hidden="true" />
              <Combobox.Input
                as={Input}
                ref={(element) => {
                  input = element;
                }}
                class="global-search-input"
                aria-label={t("dashboard.search.label")}
                placeholder={t("dashboard.search.placeholder")}
                autocomplete="off"
                autocapitalize="none"
                spellcheck={false}
                onKeyDown={(event: KeyboardEvent) => {
                  if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
                  if (input?.getAttribute("aria-activedescendant")) return;
                  event.preventDefault();
                  choose(flat()[0]);
                }}
              />
            </Combobox.Control>
            <Combobox.Content
              ref={(element) => {
                list = element;
                fades.bind(element);
              }}
              class={["global-search-results", fades.classes()]}
              onScroll={fades.measure}
              onPointerDownOutside={(event) => {
                const target = event.detail.originalEvent.target;
                if (event.detail.isContextMenu || !(target instanceof Element)) return;
                if (dialog?.contains(target) || target.closest("[data-kb-top-layer]")) return;
                props.onOpenChange(false);
              }}
            >
              <ResultHighlight onActiveRow={followActiveRow} />
              <ResultsBody onResize={fades.measure}>
                <Combobox.Listbox
                  aria-label={t("conversation.globalSearch.results")}
                  scrollToItem={(key) => scrollToKey?.(key)}
                  data-list={wanted()}
                >
                  {(collection) => (
                    <VirtualListbox
                      collection={collection()}
                      nodeKey={(node) => {
                        const section = sectionOf(node.rawValue);
                        return section ? `section:${section.kind}` : node.key;
                      }}
                      scrollElement={() => list}
                      estimateSize={(node, index) =>
                        node.type === "item" ? RESULT_HEIGHT : index === 0 ? SECTION_HEIGHT : SPACED_SECTION_HEIGHT
                      }
                      registerScrollToItem={(scroll) => {
                        scrollToKey = scroll;
                      }}
                      renderRow={(node, index, row) => (
                        <>
                          <Show when={sectionOf(node().rawValue)}>
                            {(section) => (
                              <Combobox.Section
                                class="global-search-section"
                                data-spaced={index() > 0 ? "" : undefined}
                                {...row}
                              >
                                <span>{t(SECTION_LABEL[section().kind])}</span>
                                <span class="global-search-section-count">{format.number(section().items.length)}</span>
                              </Combobox.Section>
                            )}
                          </Show>
                          <Show when={resultOf(node().rawValue)}>
                            {(result) => (
                              <Combobox.Item
                                item={node()}
                                class="global-search-result"
                                data-first={node().key === firstKey() ? "" : undefined}
                                {...row}
                              >
                                <ResultRow result={result()} query={query()} />
                                <Kbd class="global-search-result-enter" aria-hidden="true">
                                  <CornerDownLeft />
                                </Kbd>
                              </Combobox.Item>
                            )}
                          </Show>
                        </>
                      )}
                    />
                  )}
                </Combobox.Listbox>
                <Show when={flat().length === 0}>
                  <div class="global-search-empty" role="status">
                    {t("conversation.globalSearch.empty")}
                  </div>
                </Show>
              </ResultsBody>
            </Combobox.Content>
          </Combobox.Root>
          <div class="global-search-footer" aria-hidden="true">
            <span class="global-search-hint">
              <Kbd>
                <ArrowUp />
              </Kbd>
              <Kbd>
                <ArrowDown />
              </Kbd>
              {t("conversation.globalSearch.hint.navigate")}
            </span>
            <span class="global-search-hint">
              <Kbd>
                <CornerDownLeft />
              </Kbd>
              {t("conversation.globalSearch.hint.open")}
            </span>
            <span class="global-search-hint">
              <Kbd>{t("conversation.globalSearch.hint.escapeKey")}</Kbd>
              {t("conversation.globalSearch.hint.close")}
            </span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
