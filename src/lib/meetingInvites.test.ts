import { describe, expect, it } from "vitest";
import { canOpenInvite, describeInvite, invitePolicyOf, policyPatch, type InviteResponse } from "@/lib/meetingInvites";

const resp = (...r: [string, string][]): InviteResponse => ({ added: r.filter(([, x]) => x === "invited" || x === "requested").length, status: "invited", capacity: 4, used: 2, results: r.map(([name, result], i) => ({ user_id: String(i), name, result: result as never })) });

describe("describeInvite (what the host is told)", () => {
  it("claims success only for people the server stored", () => {
    expect(describeInvite(resp(["A", "invited"]))).toEqual({ title: "Invitation sent", tone: "success" });
    expect(describeInvite(resp(["A", "invited"], ["B", "invited"])).title).toBe("2 invitations sent");
  });
  it("a request that waits for the mentor is not called an invitation", () => {
    expect(describeInvite(resp(["A", "requested"]))).toEqual({ title: "Request sent to the mentor", tone: "success" });
  });
  it("every refusal has its own wording and is not success", () => {
    expect(describeInvite(resp(["A", "full"]))).toEqual({ title: "Session capacity reached", tone: "error" });
    expect(describeInvite(resp(["A", "already_in"]))).toEqual({ title: "Already in this meeting", tone: "warning" });
    expect(describeInvite(resp(["A", "already_pending"]))).toEqual({ title: "Invitation already pending", tone: "warning" });
    expect(describeInvite(resp(["A", "unavailable"])).tone).toBe("error");
  });
  it("a mixed answer says how many got through", () => {
    expect(describeInvite(resp(["A", "invited"], ["B", "full"]))).toEqual({ title: "1 of 2 invited", tone: "warning" });
  });
  it("no answer is never success", () => {
    expect(describeInvite(null).tone).toBe("error");
    expect(describeInvite(resp()).tone).toBe("error");
  });
});

describe("who may invite", () => {
  it("three modes from the two stored switches", () => {
    expect(invitePolicyOf({ allow_invites: true, allow_invite_requests: false })).toBe("open");
    expect(invitePolicyOf({ allow_invites: false, allow_invite_requests: true })).toBe("approval");
    expect(invitePolicyOf({ allow_invites: false, allow_invite_requests: false })).toBe("host_only");
    expect(invitePolicyOf({})).toBe("approval");
  });
  it("policyPatch is the exact inverse", () => {
    for (const p of ["open", "approval", "host_only"] as const) {
      const x = policyPatch(p);
      expect(invitePolicyOf({ allow_invites: x.allowInvites, allow_invite_requests: x.allowInviteRequests })).toBe(p);
    }
  });
  it("the Add member button follows the rule (the server enforces it too)", () => {
    expect(canOpenInvite({ my_role: "host", allow_invites: false, allow_invite_requests: false })).toBe(true);
    expect(canOpenInvite({ my_role: "cohost", allow_invites: false, allow_invite_requests: false })).toBe(true);
    expect(canOpenInvite({ my_role: "participant", allow_invites: false, allow_invite_requests: false })).toBe(false);
    expect(canOpenInvite({ my_role: "participant", allow_invites: false, allow_invite_requests: true })).toBe(true);
    expect(canOpenInvite({ my_role: "participant", allow_invites: true })).toBe(true);
    expect(canOpenInvite({ my_role: null, allow_invites: true })).toBe(false);
  });
});
