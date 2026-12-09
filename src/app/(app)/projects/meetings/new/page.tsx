import type { Metadata } from "next";
import Link from "next/link";
import { PageTitle } from "@/components/page/page-title";
import { MeetingForm } from "@/components/meetings/meeting-form";
import { getCurrentUser } from "@/lib/auth";
import { meetingFormData } from "@/lib/meetings";

export const metadata: Metadata = { title: "New MoM" };

export default async function NewMeetingPage({ searchParams }: PageProps<"/projects/meetings/new">) {
  const user = await getCurrentUser();
  const sp = await searchParams;
  const one = (v: unknown) => (typeof v === "string" ? v : undefined);
  const data = await meetingFormData(user, null, { boardId: one(sp.board), templateId: one(sp.template), customerId: one(sp.account) });
  return (
    <div className="flex flex-col gap-5">
      <p className="text-[13px] text-muted">
        <Link href="/projects/meetings" className="hover:underline">
          Minutes of Meeting
        </Link>{" "}
        / New
      </p>
      <PageTitle title="New Minutes of Meeting" description="Save a draft while the meeting runs; publish to send the minutes and create the action items." />
      <MeetingForm initial={data.initial} people={data.people} boards={data.boards} me={user.id} departments={data.departments} accounts={data.accounts} templates={data.templates} />
    </div>
  );
}
