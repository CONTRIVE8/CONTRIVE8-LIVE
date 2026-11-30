import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Briefcase, CalendarPlus, CheckCircle, Search, Star } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useMentorDirectory } from "@/hooks/useMentorPlatform";
import { PersonAvatar, QueryState } from "@/components/mentor/MentorUi";
import { BookDialog } from "@/components/mentor/ContactDialogs";
import { DOMAINS, EXPERIENCE, ratingText, type MentorCard } from "@/lib/mentorPlatform";

const PAGE = 12;

/** Approved mentors only (the database enforces that). Search, filters and pages are done by the server. */
export function MentorDirectory() {
  const { user } = useAuth();
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [expertise, setExpertise] = useState("all");
  const [years, setYears] = useState("0");
  const [sort, setSort] = useState("relevance");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [page, setPage] = useState(0);
  const [booking, setBooking] = useState<MentorCard | null>(null);

  useEffect(() => { const t = setTimeout(() => { setQ(text.trim()); setPage(0); }, 300); return () => clearTimeout(t); }, [text]);
  const query = useMentorDirectory({ q, expertise, sort, onlyOpen, page, pageSize: PAGE, minYears: Number(years) });
  const total = query.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const filtered = !!q || expertise !== "all" || onlyOpen || years !== "0";
  const clear = () => { setText(""); setExpertise("all"); setOnlyOpen(false); setYears("0"); setPage(0); };

  return (
    <div className="space-y-5">
      <div className="space-y-3 rounded-lg border bg-card p-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search by name, @username, domain, expertise or skill" className="pl-10" aria-label="Search mentors" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select value={expertise} onValueChange={(v) => { setExpertise(v); setPage(0); }}>
            <SelectTrigger aria-label="Domain or expertise"><SelectValue /></SelectTrigger>
            <SelectContent>{DOMAINS.map((a) => <SelectItem key={a} value={a}>{a === "all" ? "All domains" : a}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={years} onValueChange={(v) => { setYears(v); setPage(0); }}>
            <SelectTrigger aria-label="Experience"><SelectValue /></SelectTrigger>
            <SelectContent>{EXPERIENCE.map((e) => <SelectItem key={e.value} value={e.value}>{e.label}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={sort} onValueChange={(v) => { setSort(v); setPage(0); }}>
            <SelectTrigger aria-label="Sort"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="relevance">Best match</SelectItem><SelectItem value="rating">Highest rated</SelectItem><SelectItem value="availability">Available first</SelectItem></SelectContent>
          </Select>
          <div className="flex items-center gap-2 rounded-md border px-3 py-2">
            <Switch id="only-open" checked={onlyOpen} onCheckedChange={(v) => { setOnlyOpen(v); setPage(0); }} />
            <Label htmlFor="only-open" className="text-sm">Has open time slots</Label>
          </div>
        </div>
      </div>

      <QueryState query={query} empty={!!query.data && total === 0} emptyTitle={filtered ? "No mentors match your search" : "No mentors are available yet"}
        emptyHint={filtered ? "Try a different word or remove a filter." : "Mentors appear here once the CONTRIVE8 team has approved them."}
        emptyAction={filtered ? <Button size="sm" variant="outline" onClick={clear}>Clear filters</Button> : undefined} skeletonRows={4}>
        <>
          <p className="text-sm text-muted-foreground" aria-live="polite">{total} mentor{total === 1 ? "" : "s"}</p>
          <ul className={`grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3 ${query.isFetching ? "opacity-70" : ""}`}>
            {(query.data?.items ?? []).map((m) => (
              <li key={m.id}>
                <MentorResultCard m={m} isMe={m.user_id === user?.id} onBook={() => setBooking(m)} />
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <div className="flex items-center justify-center gap-3">
              <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</Button>
              <span className="text-sm text-muted-foreground">Page {page + 1} of {pages}</span>
              <Button variant="outline" size="sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </div>
          )}
        </>
      </QueryState>
      {booking && <BookDialog mentor={booking} onClose={() => setBooking(null)} />}
    </div>
  );
}

export function MentorResultCard({ m, isMe, onBook }: { m: MentorCard; isMe: boolean; onBook: () => void }) {
  const skills = (m.skills ?? []).filter((s) => !m.expertise.includes(s));
  return (
    <article className="flex h-full flex-col rounded-lg border bg-card p-5 transition-shadow " aria-label={`Mentor ${m.name}`}>
      <div className="flex items-start gap-4">
        <PersonAvatar person={m} className="h-16 w-16" />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 text-lg font-semibold leading-tight"><span className="truncate">{m.name}</span><CheckCircle className="h-4 w-4 shrink-0 text-success" aria-label="Approved mentor" /></p>
          {m.username && <p className="truncate text-sm text-muted-foreground">@{m.username}</p>}
          <p className="mt-0.5"><Badge variant="outline" className={m.availability === "unavailable" ? "border-0 bg-muted text-muted-foreground" : "border-0 bg-success/10 text-success"}>{m.availability === "unavailable" ? "Unavailable" : "Available"}</Badge></p>
          {m.headline && <p className="mt-0.5 line-clamp-2 flex items-start gap-1 text-sm text-foreground/80"><Briefcase className="mt-0.5 h-3 w-3 shrink-0" />{m.headline}</p>}
        </div>
      </div>
      <p className="mt-3 line-clamp-3 flex-1 text-sm text-muted-foreground">{m.bio || m.specialization || "This mentor hasn't written an introduction yet."}</p>
      <div className="mt-3 flex flex-wrap gap-1">
        {m.expertise.slice(0, 3).map((e) => <Badge key={e} variant="secondary" className="text-xs">{e}</Badge>)}
        {m.expertise.length > 3 && <Badge variant="outline" className="text-xs">+{m.expertise.length - 3}</Badge>}
        {skills.slice(0, 2).map((s) => <Badge key={s} variant="outline" className="text-xs">{s}</Badge>)}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-sm">
        <span className="flex items-center gap-1"><Star className={`h-4 w-4 ${m.rating != null ? "fill-warning text-warning" : "text-muted-foreground"}`} />{ratingText(m.rating, m.total_reviews)}</span>
        <span className="text-xs text-muted-foreground">
          {m.years_experience != null ? `${m.years_experience} yr${m.years_experience === 1 ? "" : "s"} experience` : "Experience not stated"}
          {m.bookable && m.session_durations.length > 0 ? ` · ${m.session_durations.join("/")} min` : ""}
        </span>
      </div>
      <div className="mt-3 flex gap-2">
        <Button asChild variant="outline" size="sm" className="flex-1"><Link to={`/dashboard/mentor/${m.id}`}>View Profile</Link></Button>
        {isMe ? (
          <Button size="sm" className="flex-1" disabled title="This is your own profile">This is you</Button>
        ) : (
          <Button size="sm" className="flex-1" onClick={onBook}>
            <CalendarPlus className="mr-1 h-4 w-4" />Book a Session
          </Button>
        )}
      </div>
      {!isMe && !m.bookable && (
        <p className="mt-1 text-center text-xs text-muted-foreground">
          {m.availability === "unavailable" ? "Not accepting new requests right now. Open Book to message them." : "No times published yet. Open Book to message them."}
        </p>
      )}
    </article>
  );
}
