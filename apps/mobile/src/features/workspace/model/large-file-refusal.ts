import type { RemoteTeamCommandResult } from "@openbot/team-client/remote-peer";

export class LargeFileRefusal extends Error {
  readonly file: NonNullable<RemoteTeamCommandResult["refusedFile"]>;
  readonly reference: string | undefined;

  constructor(message: string, file: LargeFileRefusal["file"], reference: string | undefined) {
    super(message);
    this.name = "LargeFileRefusal";
    this.file = file;
    this.reference = reference;
  }
}
