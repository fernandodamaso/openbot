import { plainTextDirection } from "../../../content-direction";

export function DirectedText(props: { text: string }) {
  return <bdi dir={plainTextDirection(props.text)}>{props.text}</bdi>;
}
