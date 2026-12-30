import {
  clampExploreAspectRatio,
  STUDIO_EXPLORE_CATEGORIES,
  STUDIO_EXPLORE_COVER_BASE64_LIMIT,
  STUDIO_EXPLORE_COVER_MAX_BYTES,
  STUDIO_EXPLORE_COVER_MIME_TYPES,
  STUDIO_EXPLORE_DESCRIPTION_LIMIT,
  type StudioExploreCategory,
  type StudioExploreCoverMimeType,
} from "@openbot/contracts/studio-explore";
import {
  IconButton,
  Input,
  RefreshCw,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  Upload,
} from "@openbot/ui";
import { createEffect, createSignal, Show } from "solid-js";
import { blobDataUrl } from "../../blob-data-url";
import { useText } from "../../text";
import { STUDIO_EXPLORE_CATEGORY_LABEL, StudioExploreCover } from "./StudioExploreCover";

export interface CoverDraft {
  base64: string;
  mimeType: StudioExploreCoverMimeType;
  aspectRatio: number;
  previewUrl: string;
}

function isCoverMimeType(value: string): value is StudioExploreCoverMimeType {
  return STUDIO_EXPLORE_COVER_MIME_TYPES.some((type) => type === value);
}

function measureImageAspectRatio(dataUrl: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const image = new window.Image();
    image.onload = () => {
      if (image.naturalWidth > 0 && image.naturalHeight > 0)
        resolve(clampExploreAspectRatio(image.naturalWidth / image.naturalHeight));
      else reject(new Error("Invalid image dimensions."));
    };
    image.onerror = () => reject(new Error("Failed to decode image."));
    image.src = dataUrl;
  });
}

async function readCover(file: File): Promise<CoverDraft | null> {
  if (!isCoverMimeType(file.type) || file.size <= 0 || file.size > STUDIO_EXPLORE_COVER_MAX_BYTES) return null;
  const mimeType = file.type;
  try {
    const previewUrl = await blobDataUrl(file);
    const comma = previewUrl.indexOf(",");
    const base64 = comma < 0 ? "" : previewUrl.slice(comma + 1);
    if (!base64 || base64.length > STUDIO_EXPLORE_COVER_BASE64_LIMIT) return null;
    return { base64, mimeType, aspectRatio: await measureImageAspectRatio(previewUrl), previewUrl };
  } catch {
    return null;
  }
}

export function ShareExploreDetails(props: {
  appId: string;
  title: string;
  coverUrl: string | null;
  description: string;
  category: StudioExploreCategory;
  disabled: boolean;
  invalid: boolean;
  capturing: boolean;
  onCapture?: (() => void) | undefined;
  onCover: (cover: CoverDraft | null) => void;
  onDescription: (value: string) => void;
  onCategory: (value: StudioExploreCategory) => void;
}) {
  const { t } = useText();
  const [body, setBody] = createSignal<HTMLDivElement>();
  let fileInput: HTMLInputElement | undefined;
  let descriptionField: HTMLTextAreaElement | undefined;

  createEffect(
    () => props.invalid,
    (invalid) => {
      if (invalid) descriptionField?.focus();
    },
  );

  return (
    <div ref={setBody} class="site-explore">
      <div class="site-explore-cover">
        <StudioExploreCover
          app={{ id: props.appId, title: props.title, category: props.category, coverUrl: props.coverUrl }}
          compact
        />
        <div class="site-explore-cover-actions">
          <Show when={props.onCapture}>
            {(capture) => (
              <IconButton
                type="button"
                variant="secondary"
                size="icon-sm"
                label={t("app.gameStudio.shareCoverRetake")}
                loading={props.capturing}
                disabled={props.disabled || props.capturing}
                onClick={() => capture()()}
              >
                <RefreshCw aria-hidden="true" />
              </IconButton>
            )}
          </Show>
          <IconButton
            type="button"
            variant="secondary"
            size="icon-sm"
            label={t("app.gameStudio.shareCoverUpload")}
            disabled={props.disabled}
            onClick={() => fileInput?.click()}
          >
            <Upload aria-hidden="true" />
          </IconButton>
        </div>
        <Input
          ref={fileInput}
          type="file"
          accept={STUDIO_EXPLORE_COVER_MIME_TYPES.join(",")}
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void readCover(file).then(props.onCover);
          }}
        />
      </div>
      <Textarea
        ref={descriptionField}
        rows={2}
        maxlength={STUDIO_EXPLORE_DESCRIPTION_LIMIT}
        aria-label={t("app.gameStudio.shareDescription")}
        placeholder={t("app.gameStudio.shareDescriptionPlaceholder")}
        value={props.description}
        disabled={props.disabled}
        invalid={props.invalid}
        onValueChange={props.onDescription}
      />
      <Select<StudioExploreCategory>
        options={[...STUDIO_EXPLORE_CATEGORIES]}
        optionTextValue={(option) => t(STUDIO_EXPLORE_CATEGORY_LABEL[option])}
        value={props.category}
        disabled={props.disabled}
        onChange={(next) => next && next !== props.category && props.onCategory(next)}
        itemComponent={(item) => (
          <SelectItem item={item.item}>{t(STUDIO_EXPLORE_CATEGORY_LABEL[item.item.rawValue])}</SelectItem>
        )}
      >
        <SelectTrigger aria-label={t("app.gameStudio.shareCategory")}>
          <SelectValue<StudioExploreCategory>>
            {(state) => t(STUDIO_EXPLORE_CATEGORY_LABEL[state.selectedOption()])}
          </SelectValue>
        </SelectTrigger>
        <SelectContent mount={body()} />
      </Select>
    </div>
  );
}
