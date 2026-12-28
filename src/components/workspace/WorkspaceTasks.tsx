import type { useWorkspaceDetail } from "@/hooks/useIdeaWorkspace";
type WorkspaceData = ReturnType<typeof useWorkspaceDetail>;
import { useMemo, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CalendarDays, ChevronDown, ChevronUp, Loader2, MessageSquare, Plus, Trash2, UserPlus, Lock } from "lucide-react";
import type { UseMutationResult } from "@tanstack/react-query";
import { PersonAvatar } from "@/components/workspace/TeamBits";
import { useTaskComments } from "@/hooks/useWorkspaceTeam";
import { TASK_FILTERS, filterTasks, isDone, isTaskOverdue, personName, sortTasks, taskCounts, type TaskFilter, type TeamMember } from "@/lib/teamWorkspace";

interface Props {
  workspaceId: string;
  tasks: WorkspaceData["tasks"];
  members: TeamMember[];
  assignees: Record<string, string[]>;
  currentUserId: string | undefined;
  canEdit: boolean;
  createTask: WorkspaceData["createTask"];
  updateTask: WorkspaceData["updateTask"];
  deleteTask: UseMutationResult<void, Error, string>;
  setTaskAssignees: UseMutationResult<void, Error, { taskId: string; userIds: string[] }>;
}

const priorityColors: Record<string, string> = {
  high: "bg-destructive/10 text-destructive border-destructive/20",
  medium: "bg-warning/10 text-warning border-warning/20",
  low: "bg-success/10 text-success border-success/20",
};
const STATUS_LABEL: Record<string, string> = { todo: "To do", in_progress: "In progress", done: "Done" };
const newId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

function AssigneePicker({ members, value, onChange, disabled }: { members: TeamMember[]; value: string[]; onChange: (ids: string[]) => void; disabled?: boolean }) {
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1.5" disabled={disabled} aria-label="Assign people">
          <UserPlus className="h-3.5 w-3.5" />{value.length === 0 ? "Assign" : `${value.length} assigned`}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-2" align="start">
        <p className="text-xs text-muted-foreground px-1 pb-1">Pick one or more people</p>
        <div className="max-h-60 overflow-auto space-y-0.5">
          {members.map((m) => (
            <label key={m.user_id} className="flex items-center gap-2 rounded px-1.5 py-1.5 text-sm hover:bg-accent cursor-pointer">
              <Checkbox checked={value.includes(m.user_id)} onCheckedChange={() => toggle(m.user_id)} aria-label={personName(m)} />
              <PersonAvatar person={m} className="h-5 w-5" /><span className="truncate">{personName(m)}</span>
            </label>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Comments({ taskId, workspaceId, canEdit, me }: { taskId: string; workspaceId: string; canEdit: boolean; me: string | undefined }) {
  const { list, add, remove } = useTaskComments(taskId, workspaceId);
  const [text, setText] = useState("");
  const post = async () => { if (!text.trim()) return; try { await add.mutateAsync(text); setText(""); } catch { /* toast shown */ } };
  return (
    <div className="mt-3 border-t pt-3 space-y-2" data-testid="task-comments">
      {list.isLoading ? <p className="text-xs text-muted-foreground flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" /> Loading comments…</p>
        : list.isError ? <p className="text-xs text-destructive" role="alert">Couldn't load the comments. <button className="underline" onClick={() => list.refetch()}>Retry</button></p>
        : (list.data ?? []).length === 0 ? <p className="text-xs text-muted-foreground">No comments yet.</p>
        : (list.data ?? []).map((c) => (
          <div key={c.id} className="flex gap-2 text-sm">
            <PersonAvatar person={c.author} className="h-6 w-6" />
            <div className="flex-1 min-w-0">
              <p className="text-xs text-muted-foreground"><span className="font-medium text-foreground">{personName(c.author)}</span> · {formatDistanceToNow(new Date(c.created_at), { addSuffix: true })}</p>
              <p className="whitespace-pre-wrap break-words">{c.body}</p>
            </div>
            {c.user_id === me && canEdit && <Button variant="ghost" size="icon" className="h-6 w-6" aria-label="Delete comment" onClick={() => remove.mutate(c.id)}><Trash2 className="h-3 w-3" /></Button>}
          </div>
        ))}
      {canEdit && (
        <div className="flex gap-2">
          <Textarea rows={1} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a comment…" className="min-h-9 bg-background" aria-label="Comment" />
          <Button size="sm" onClick={post} disabled={!text.trim() || add.isPending}>{add.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : "Post"}</Button>
        </div>
      )}
    </div>
  );
}

export function WorkspaceTasks({ workspaceId, tasks, members, assignees, currentUserId, canEdit, createTask, updateTask, deleteTask, setTaskAssignees }: Props) {
  const [newTitle, setNewTitle] = useState("");
  const [newPriority, setNewPriority] = useState("medium");
  const [newDue, setNewDue] = useState("");
  const [newWho, setNewWho] = useState<string[]>([]);
  const [filter, setFilter] = useState<TaskFilter>("all");
  const [open, setOpen] = useState<string | null>(null);
  const [requestId, setRequestId] = useState(newId);

  const byId = useMemo(() => new Map(members.map((m) => [m.user_id, m])), [members]);
  const counts = useMemo(() => taskCounts(tasks, currentUserId, assignees), [tasks, currentUserId, assignees]);
  const visible = useMemo(() => sortTasks(filterTasks(tasks, filter, currentUserId, assignees)), [tasks, filter, currentUserId, assignees]);
  const progress = tasks.length ? Math.round((counts.completed / tasks.length) * 100) : 0;

  const handleAdd = async () => {
    if (!newTitle.trim() || createTask.isPending) return;
    try {
      await createTask.mutateAsync({ title: newTitle.trim(), priority: newPriority, due_date: newDue || null, assignees: newWho, request_id: requestId });
      setNewTitle(""); setNewDue(""); setNewWho([]); setRequestId(newId());
    } catch { /* toast shown by the hook; the form keeps what was typed and the same request id, so a retry can't duplicate */ }
  };

  return (
    <div className="space-y-4">
      {!canEdit && <p className="flex items-center gap-2 text-sm text-muted-foreground rounded-lg bg-muted/50 px-3 py-2" role="note"><Lock className="h-4 w-4" /> You can see the tasks but not change them.</p>}

      {canEdit && (
        <Card className="bg-card/80 border-border/50">
          <CardContent className="pt-6 space-y-2">
            <div className="flex flex-col sm:flex-row gap-2">
              <Input placeholder="Add a new task..." aria-label="New task title" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handleAdd()} className="bg-background flex-1" />
              <Select value={newPriority} onValueChange={setNewPriority}>
                <SelectTrigger className="sm:w-28" aria-label="Priority"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="high">High</SelectItem><SelectItem value="medium">Medium</SelectItem><SelectItem value="low">Low</SelectItem></SelectContent>
              </Select>
              <Input type="date" aria-label="Deadline" value={newDue} onChange={(e) => setNewDue(e.target.value)} className="sm:w-40 bg-background" />
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {members.length > 1 && <AssigneePicker members={members} value={newWho} onChange={setNewWho} />}
              <Button onClick={handleAdd} disabled={!newTitle.trim() || createTask.isPending} className="ml-auto">
                {createTask.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> : <Plus className="h-4 w-4 mr-1.5" />} Add task
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="Filter tasks">
          {TASK_FILTERS.map((f) => (
            <Button key={f.value} role="tab" aria-selected={filter === f.value} size="sm" variant={filter === f.value ? "default" : "outline"} className="h-8 shrink-0 gap-1.5" onClick={() => setFilter(f.value)}>
              {f.label}<span className="text-[11px] opacity-80" data-testid={`task-count-${f.value}`}>{counts[f.value]}</span>
            </Button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{counts.completed} of {tasks.length} done{tasks.length ? ` (${progress}%)` : ""}</p>
      </div>

      <div className="space-y-2" data-testid="task-list">
        {visible.length === 0 ? (
          <Card className="bg-card/80 border-border/50"><CardContent className="py-8 text-center text-sm text-muted-foreground">
            {tasks.length === 0 ? (canEdit ? "No tasks yet. Add one above!" : "No tasks yet.") : "No tasks match this filter."}
          </CardContent></Card>
        ) : visible.map((task) => {
          const who = (assignees[task.id] ?? []).map((id) => byId.get(id)).filter(Boolean) as TeamMember[];
          const overdue = isTaskOverdue(task);
          const done = isDone(task);
          const editor = byId.get(task.updated_by ?? "");
          const expanded = open === task.id;
          return (
            <Card key={task.id} className={`bg-card/80 border-border/50 ${done ? "opacity-70" : ""}`} data-testid="task-row">
              <CardContent className="p-3">
                <div className="flex items-start gap-3">
                  <Checkbox className="mt-1" checked={done} disabled={!canEdit || updateTask.isPending} aria-label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
                    onCheckedChange={() => updateTask.mutate({ id: task.id, status: done ? "todo" : "done" })} />
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-start gap-2 flex-wrap">
                      <span className={`text-sm font-medium break-words ${done ? "line-through" : ""}`}>{task.title}</span>
                      <Badge variant="outline" className={priorityColors[task.priority] || ""}>{task.priority}</Badge>
                      {overdue && <Badge variant="destructive" className="text-[10px]">Overdue</Badge>}
                    </div>
                    <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground">
                      {canEdit ? (
                        <Select value={task.status} onValueChange={(v) => updateTask.mutate({ id: task.id, status: v })}>
                          <SelectTrigger className="h-7 w-32 text-xs" aria-label={`Status of ${task.title}`}><SelectValue /></SelectTrigger>
                          <SelectContent>{Object.entries(STATUS_LABEL).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                        </Select>
                      ) : <Badge variant="secondary">{STATUS_LABEL[task.status] ?? task.status}</Badge>}
                      {canEdit ? (
                        <label className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" />
                          <input type="date" aria-label={`Deadline of ${task.title}`} className="bg-transparent border rounded px-1 h-7 text-xs" value={task.due_date ? String(task.due_date).slice(0, 10) : ""}
                            onChange={(e) => updateTask.mutate({ id: task.id, due_date: e.target.value || null })} />
                        </label>
                      ) : task.due_date ? <span className="flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" />{String(task.due_date).slice(0, 10)}</span> : null}
                      {canEdit && members.length > 1 && <AssigneePicker members={members} value={assignees[task.id] ?? []} onChange={(ids) => setTaskAssignees.mutate({ taskId: task.id, userIds: ids })} disabled={setTaskAssignees.isPending} />}
                    </div>
                    <div className="flex items-center gap-2 flex-wrap text-xs text-muted-foreground">
                      {who.length > 0 ? (<span className="flex items-center gap-1.5" data-testid="task-assignees"><span className="flex -space-x-1.5">{who.slice(0, 4).map((m) => <PersonAvatar key={m.user_id} person={m} className="h-5 w-5 border border-card" />)}</span>{who.map(personName).join(", ")}</span>)
                        : <span>Unassigned</span>}
                      <span>· updated {formatDistanceToNow(new Date(task.updated_at ?? task.created_at), { addSuffix: true })}{editor ? ` by ${personName(editor)}` : ""}</span>
                      {done && task.completed_at && <span>· completed {formatDistanceToNow(new Date(task.completed_at), { addSuffix: true })}{byId.get(task.completed_by) ? ` by ${personName(byId.get(task.completed_by))}` : ""}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button variant="ghost" size="icon" className="h-8 w-8" aria-expanded={expanded} aria-label={`${expanded ? "Hide" : "Show"} comments on ${task.title}`} onClick={() => setOpen(expanded ? null : task.id)}>
                      <MessageSquare className="h-4 w-4" />{expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                    </Button>
                    {canEdit && <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" aria-label={`Delete ${task.title}`} onClick={() => deleteTask.mutate(task.id)}><Trash2 className="h-4 w-4" /></Button>}
                  </div>
                </div>
                {expanded && <Comments taskId={task.id} workspaceId={workspaceId} canEdit={canEdit} me={currentUserId} />}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
