export const AUDIENCE_PHONE_ID = "send-link";

function openPhoneForm(event: MouseEvent): void {
  const form = document.getElementById(AUDIENCE_PHONE_ID);
  const input = form?.querySelector("input");
  if (!form || !input) return;
  event.preventDefault();
  input.focus({ preventScroll: true });
  form.scrollIntoView({ block: "center" });
}

export function AudiencePhoneLink(props: { label: string; class: string }) {
  return (
    <a href={`#${AUDIENCE_PHONE_ID}`} class={`${props.class} audience-for-phone`} onClick={openPhoneForm}>
      {props.label}
    </a>
  );
}
