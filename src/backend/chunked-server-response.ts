import { type IncomingMessage, type OutgoingHttpHeader, type OutgoingHttpHeaders, ServerResponse } from "node:http";

type ReplyHeaders = OutgoingHttpHeaders | OutgoingHttpHeader[];

function withoutContentLength(headers: ReplyHeaders | undefined): ReplyHeaders | undefined {
  if (headers === undefined || Array.isArray(headers)) return headers;
  return Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== "content-length"));
}

export class ChunkedServerResponse<Request extends IncomingMessage = IncomingMessage> extends ServerResponse<Request> {
  override writeHead(
    statusCode: number,
    ...[first, second]:
      | [statusMessage?: string | undefined, headers?: ReplyHeaders | undefined]
      | [headers?: ReplyHeaders | undefined]
  ): this {
    this.removeHeader("content-length");
    return typeof first === "string"
      ? super.writeHead(statusCode, first, withoutContentLength(second))
      : super.writeHead(statusCode, withoutContentLength(first ?? second));
  }
}
