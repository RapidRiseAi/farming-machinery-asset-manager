import { readRequestId, REQUEST_FIELD } from "@/lib/request-id";

/**
 * The id the phone chose for the record a form creates (17 Dec 2026, the founder: "if i make a
 * record offline i should be able to view it and use it"). A client, a client's vehicle or a quote
 * made with no signal is opened, and worked on, on the phone before FLEETWISE has seen it, and what
 * is added to it names it by id; so the record takes the form's own request id (RequestIdInput),
 * which the phone holds from the moment it was saved.
 */
export function chosenRecordId(formData: FormData, field: string = REQUEST_FIELD): string | null {
  return readRequestId(formData.get(field));
}

/** The database's answer when that id is already taken: the record is then made with a new one. */
export function idTaken(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  return error?.code === "23505" && /_pkey/.test(error.message ?? "");
}
