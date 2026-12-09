"use client";

import { useState } from "react";
import { deleteTemplate, saveTemplate } from "@/app/actions/meetings";
import { CheckboxField, SelectField, TextArea, TextField } from "@/components/forms/fields";
import { FormDialog, useFormErrors } from "@/components/forms/form-dialog";
import { MEETING_CATEGORIES, MEETING_CATEGORY_LABEL, MEETING_VISIBILITY, MEETING_VISIBILITY_LABEL, RECURRENCES, RECURRENCE_LABEL, WEEKDAYS } from "@/lib/meeting-options";

type Opt = { id: string; name: string };
export type TemplateOptions = { people: Opt[]; departments: Opt[]; accounts: Opt[]; boards: { id: string; name: string; groups: Opt[] }[] };
export type TemplateValues = {
  id: string;
  name: string;
  title: string;
  category: string;
  customerId: string | null;
  visibility: string;
  departmentId: string | null;
  boardId: string | null;
  groupId: string | null;
  location: string | null;
  agenda: string | null;
  attendeeIds: string[];
  recurrence: string | null;
  weekday: number | null;
  monthDay: number | null;
  time: string;
  startsOn: string | null;
  active: boolean;
};

const opts = (list: Opt[]) => list.map((x) => ({ value: x.id, label: x.name }));

function Fields({ t, o }: { t?: TemplateValues; o: TemplateOptions }) {
  const [category, setCategory] = useState(t?.category ?? "internal");
  const [visibility, setVisibility] = useState(t?.visibility ?? "attendees");
  const [recurrence, setRecurrence] = useState(t?.recurrence ?? "");
  const [boardId, setBoardId] = useState(t?.boardId ?? "");
  const err = useFormErrors().fieldErrors;
  const board = o.boards.find((b) => b.id === boardId);
  return (
    <>
      {t && <input type="hidden" name="id" value={t.id} />}
      <TextField name="name" label="Template name" required defaultValue={t?.name} placeholder="e.g. Weekly Sales Sync" />
      <TextField name="title" label="Meeting title" required defaultValue={t?.title} />
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Category
        <select name="category" value={category} onChange={(e) => setCategory(e.target.value)} className="input font-normal">
          {MEETING_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {MEETING_CATEGORY_LABEL[c]}
            </option>
          ))}
        </select>
      </label>
      {category === "client" ? <SelectField name="customerId" label="Account" options={opts(o.accounts)} defaultValue={t?.customerId ?? ""} placeholder="—" /> : <span className="hidden sm:block" />}
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Who can read
        <select name="visibility" value={visibility} onChange={(e) => setVisibility(e.target.value)} className="input font-normal">
          {MEETING_VISIBILITY.map((v) => (
            <option key={v} value={v}>
              {MEETING_VISIBILITY_LABEL[v]}
            </option>
          ))}
        </select>
      </label>
      {visibility === "department" ? <SelectField name="departmentId" label="Department" options={opts(o.departments)} defaultValue={t?.departmentId ?? ""} placeholder="Choose…" /> : <span className="hidden sm:block" />}
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Project / board
        <select name="boardId" value={boardId} onChange={(e) => setBoardId(e.target.value)} className={`input font-normal ${err?.boardId ? "border-bad" : ""}`}>
          <option value="">General — action items go to Tasks</option>
          {o.boards.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        {err?.boardId && <span className="text-xs font-normal text-bad">{err.boardId}</span>}
      </label>
      {board ? <SelectField name="groupId" label="Group for new items" options={opts(board.groups)} defaultValue={t?.groupId ?? ""} placeholder="First group" /> : <span className="hidden sm:block" />}
      <TextField name="location" label="Place / link" wide defaultValue={t?.location ?? ""} />
      <TextArea name="agenda" label="Standing agenda" wide rows={3} defaultValue={t?.agenda ?? ""} />
      <fieldset className="flex flex-col gap-1 sm:col-span-2">
        <legend className="mb-1 text-[13px] font-semibold">Attendees</legend>
        <div className="flex flex-wrap gap-1.5">
          {o.people.map((p) => (
            <label key={p.id} className="flex cursor-pointer items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[13px] has-checked:border-accent has-checked:bg-accent-soft">
              <input type="checkbox" name="attendees" value={p.id} defaultChecked={t?.attendeeIds.includes(p.id)} className="size-3.5 accent-[var(--accent)]" />
              {p.name}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex flex-col gap-1 text-[13px] font-semibold">
        Repeats
        <select name="recurrence" value={recurrence} onChange={(e) => setRecurrence(e.target.value)} className="input font-normal">
          <option value="">No — template only</option>
          {RECURRENCES.map((r) => (
            <option key={r} value={r}>
              {RECURRENCE_LABEL[r]}
            </option>
          ))}
        </select>
      </label>
      <TextField name="time" label="Time (WIB)" type="time" required defaultValue={t?.time ?? "09:00"} />
      {(recurrence === "weekly" || recurrence === "biweekly") && (
        <SelectField name="weekday" label="Day" options={WEEKDAYS.map((d, i) => ({ value: String(i + 1), label: d }))} defaultValue={String(t?.weekday ?? 1)} />
      )}
      {recurrence === "monthly" && <TextField name="monthDay" label="Day of the month (1–28)" type="number" min="1" max="28" defaultValue={String(t?.monthDay ?? 1)} />}
      {recurrence && <TextField name="startsOn" label="First meeting" type="date" defaultValue={t?.startsOn ?? ""} hint="Every 2 weeks counts from here." />}
      {recurrence && <p className="text-xs text-muted sm:col-span-2">On each meeting day at 06:00 WIB a draft MoM opens with this set-up and the action items still open from last time; you and the attendees get a notification.</p>}
      {t && <CheckboxField name="active" label="Active" defaultChecked={t.active} hint="Untick to pause the schedule." />}
    </>
  );
}

export function TemplateButton({ t, o }: { t?: TemplateValues; o: TemplateOptions }) {
  return (
    <FormDialog trigger={t ? "Edit" : "+ Template"} triggerClassName={t ? "btn px-2.5 py-1 text-[13px]" : "btn btn-primary"} title={t ? `Edit template: ${t.name}` : "New meeting template"} action={saveTemplate} submitLabel={t ? "Save" : "Create template"} size="wide">
      <Fields t={t} o={o} />
    </FormDialog>
  );
}

export function DeleteTemplateButton({ id, name }: { id: string; name: string }) {
  return (
    <FormDialog trigger="Delete" triggerClassName="btn px-2.5 py-1 text-[13px] text-bad" title={`Delete template “${name}”?`} description="The schedule stops. MoMs already made from it stay." action={deleteTemplate} submitLabel="Delete" danger>
      <input type="hidden" name="id" value={id} />
    </FormDialog>
  );
}
