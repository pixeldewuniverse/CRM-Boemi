import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageTitle } from "@/components/page/page-title";
import { MeetingForm } from "@/components/meetings/meeting-form";
import { getCurrentUser } from "@/lib/auth";
import { loadMeeting, meetingFormData } from "@/lib/meetings";

export const metadata: Metadata = { title: "Edit MoM" };

export default async function EditMeetingPage({ params }: PageProps<"/projects/meetings/[id]/edit">) {
  const user = await getCurrentUser();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const found = await loadMeeting(user, id);
  if (!found) notFound();
  if (!found.canEdit) {
    return <PageTitle title="You can't edit this MoM" description="Only its author, a Super Admin and full editors of its board can change it." />;
  }
  const data = await meetingFormData(user, found);
  return (
    <div className="flex flex-col gap-5">
      <p className="text-[13px] text-muted">
        <Link href="/projects/meetings" className="hover:underline">
          Minutes of Meeting
        </Link>{" "}
        /{" "}
        <Link href={`/projects/meetings/${id}`} className="hover:underline">
          {found.meeting.code}
        </Link>{" "}
        / Edit
      </p>
      <PageTitle title={`Edit ${found.meeting.code}`} description={found.meeting.status === "published" ? "New action items are created as soon as you save. Items already on a board are edited there." : "Still a draft — nothing has been sent yet."} />
      <MeetingForm initial={data.initial} people={data.people} boards={data.boards} me={user.id} departments={data.departments} accounts={data.accounts} templates={data.templates} />
    </div>
  );
}
