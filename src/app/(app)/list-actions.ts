"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { signedUrl } from "@/lib/media";
import { MAX_PEOPLE, readPeople } from "@/lib/newsletters/contacts";
import { importMailchimpOptOuts, syncMailchimpLists } from "@/lib/newsletters/mailchimp";
import { sendTestCopy } from "@/lib/newsletters/send";
import { EVENTS, TRACKING_SECRET } from "@/lib/newsletters/tracking";
import { hubOrigin } from "@/lib/origin";
import { audit, can } from "@/lib/policy";
import { getJsonSecret, setSecret } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();

function back(path: string, kind: "ok" | "error", message: string): never {
  revalidatePath("/lists", "layout");
  redirect(`${path}?${kind}=${encodeURIComponent(message)}`);
}

async function requireLists() {
  const session = await requireProfile();
  if (!can(session.profile, "lists.manage")) redirect("/");
  return session;
}

export async function createList(formData: FormData) {
  const { supabase, user } = await requireLists();
  const name = text(formData, "name").slice(0, 120);
  if (!name) back("/lists", "error", "Give the list a name.");
  const { data, error } = await supabase.from("mailing_lists").insert({ name, description: text(formData, "description").slice(0, 500) || null }).select("id").single();
  if (error) back("/lists", "error", error.code === "23505" ? "There is already a list with that name." : error.message);
  void audit(supabase, { actorId: user.id, type: "list.created", detail: { id: data!.id, name } });
  back(`/lists/${data!.id}`, "ok", "List created. Now add people to it.");
}

export async function deleteList(formData: FormData) {
  const { supabase, user } = await requireLists();
  const id = text(formData, "id");
  if (text(formData, "confirm") !== "yes") back(`/lists/${id}`, "error", "Tick the box to confirm first.");
  const { data, error } = await supabase.from("mailing_lists").delete().eq("id", id).select("name");
  if (error || !data?.length) back(`/lists/${id}`, "error", error?.message ?? "It could not be deleted.");
  void audit(supabase, { actorId: user.id, type: "list.deleted", detail: { id, name: data![0].name } });
  back("/lists", "ok", `"${data![0].name}" was deleted.`);
}

export async function addPeople(formData: FormData) {
  const { supabase, user } = await requireLists();
  const id = text(formData, "id");
  const path = `/lists/${id}`;
  const file = formData.get("file");
  const input = file instanceof File && file.size ? await file.text() : text(formData, "people");
  const consent = text(formData, "consent").slice(0, 300);
  if (!input) back(path, "error", "Paste some addresses or choose a CSV file.");
  if (formData.get("agreed") !== "on" || consent.length < 3) back(path, "error", "Say how these people agreed to hear from SAVI, and tick the box.");
  const { people, rejected } = readPeople(input);
  if (!people.length) back(path, "error", "No email addresses were found. A spreadsheet needs a column headed Email, saved as CSV.");
  if (people.length > MAX_PEOPLE) back(path, "error", `That is ${people.length.toLocaleString("en-US")} people. Add at most ${MAX_PEOPLE.toLocaleString("en-US")} at a time.`);
  const { data, error } = await supabase.rpc("add_contacts", { target_list: id, people, how: consent });
  if (error) back(path, "error", error.message);
  const r = (data as { added: number; already: number; opted_out: number }[])[0];
  // Numbers only: addresses stay out of the activity log.
  void audit(supabase, { actorId: user.id, type: "list.people.added", detail: { id, ...r, consent } });
  const notes = [r.already && `${r.already} already on it`, r.opted_out && `${r.opted_out} left out because they unsubscribed or their address does not work`, rejected && `${rejected} without a usable address`].filter(Boolean);
  back(path, "ok", `${r.added} added${notes.length ? `; ${notes.join("; ")}` : ""}.`);
}

export async function changeContact(formData: FormData) {
  const { supabase, user } = await requireLists();
  const list = text(formData, "list");
  const contact = text(formData, "contact");
  const intent = text(formData, "intent");
  const path = `/lists/${list}`;
  const { data, error } =
    intent === "remove"
      ? await supabase.from("mailing_list_members").delete().match({ list_id: list, contact_id: contact }).select("contact_id")
      : intent === "erase"
        ? await supabase.from("contacts").delete().eq("id", contact).select("id")
        : await supabase.rpc("set_contact_status", { target: contact, wanted: intent === "rejoin" ? "subscribed" : "unsubscribed" });
  if (error) back(path, "error", error.message);
  if (!data || (Array.isArray(data) && !data.length)) back(path, "error", "That could not be done. They may have changed; look again.");
  void audit(supabase, { actorId: user.id, type: `list.person.${intent}`, detail: { list, contact } });
  back(path, "ok", { remove: "Removed from this list.", erase: "Erased from the hub.", rejoin: "Signed back up." }[intent] ?? "Unsubscribed from every list.");
}

export async function refreshMailchimp() {
  await requireLists();
  let count: number;
  try {
    count = await syncMailchimpLists(createAdminClient()!);
  } catch (error) {
    return back("/lists", "error", error instanceof Error ? error.message : "Mailchimp could not be read.");
  }
  back("/lists", "ok", `${count} Mailchimp ${count === 1 ? "audience" : "audiences"} up to date.`);
}

/** For moving from Mailchimp to lists kept in the hub: nobody who opted out there is emailed from here. */
export async function bringOptOuts() {
  const { supabase, user, profile } = await requireLists();
  if (!can(profile, "integrations.manage")) back("/lists", "error", "Only an admin can do that.");
  let count: number;
  try {
    count = await importMailchimpOptOuts(createAdminClient()!);
  } catch (error) {
    return back("/lists", "error", `Not everyone was brought over, so press it again. ${error instanceof Error ? error.message : ""}`.trim());
  }
  void audit(supabase, { actorId: user.id, type: "list.optouts.imported", detail: { count } });
  back("/lists", "ok", `${count.toLocaleString("en-US")} more people from Mailchimp will never be emailed by the hub's own lists.`);
}

/** Asks Resend to report deliveries, opens, clicks and bounces to the hub, and saves the secret it signs them with. */
export async function turnOnReports() {
  const { supabase, user, profile } = await requireLists();
  if (!can(profile, "integrations.manage")) back("/lists", "error", "Only an admin can do that.");
  const { api_key } = await getJsonSecret("integration:resend");
  if (!api_key) back("/lists", "error", "Connect Email (Resend) under Integrations first.");
  let problem: string | null = null;
  try {
    const res = await fetch("https://api.resend.com/webhooks", {
      method: "POST",
      headers: { Authorization: `Bearer ${api_key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: `${hubOrigin()}/api/email/events`, events: Object.keys(EVENTS) }),
      signal: AbortSignal.timeout(20_000),
    });
    const data = (await res.json().catch(() => ({}))) as { signing_secret?: string; name?: string; message?: string };
    if (data.name === "restricted_api_key") problem = "This Resend key can only send. Create one with Full access in Resend, save it under Integrations, then try again.";
    else if (!res.ok || !data.signing_secret) problem = `Resend: ${data.message ?? `error ${res.status}`}`;
    else await setSecret(TRACKING_SECRET, data.signing_secret);
  } catch {
    problem = "Resend could not be reached. Try again in a minute.";
  }
  if (problem) back("/lists", "error", problem);
  void audit(supabase, { actorId: user.id, type: "email.reports.on" });
  back("/lists", "ok", "Delivery reports are on. To count opens and clicks too, turn on tracking for your domain in Resend.");
}

/** Sends the saved piece to the person asking, and nobody else. */
export async function sendTest(id: string): Promise<{ error?: string; ok?: string }> {
  const { supabase, user } = await requireProfile();
  const { data: piece } = await supabase.from("content_items").select("channel, title, body, media_items(storage_path)").eq("id", id).in("channel", ["email", "newsletter"]).maybeSingle();
  if (!piece || !user.email) return { error: "That piece could not be read." };
  const admin = createAdminClient();
  if (!admin) return { error: "The server is missing its service key." };
  const path = (piece.media_items as unknown as { storage_path: string | null } | null)?.storage_path;
  const problem = await sendTestCopy(admin, piece, path ? await signedUrl(admin, path) : null, user.email);
  return problem ? { error: problem } : { ok: `Test sent to ${user.email}.` };
}
