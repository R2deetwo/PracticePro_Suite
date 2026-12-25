import { describe, expect, it } from "vitest";
import { BillingModel, CalendarEvent, Matter, MatterStatus, MatterType } from "../../src/types";
import {
  getCourtHearings,
  getCourtModeMatters,
  hasCaseDetails,
  mergeLiveTranscriptDraft,
} from "../../src/components/aloa/courtModeUtils";

const makeMatter = (overrides: Partial<Matter> = {}): Matter => ({
  id: "matter-1",
  firmId: "firm-1",
  referenceNumber: "REF-1",
  title: "Sample litigation matter",
  type: MatterType.CivilLitigation,
  clientId: "client-1",
  court: "High Court",
  judicialDivision: "Lagos",
  stage: "Hearing",
  stageLastUpdated: "2026-03-01",
  createdAt: "2026-01-01",
  hourlyRate: 0,
  billingModel: BillingModel.Hourly,
  status: MatterStatus.Active,
  assignedUsers: [],
  ...overrides,
});

const makeEvent = (overrides: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: "event-1",
  firmId: "firm-1",
  title: "Court hearing",
  type: "Hearing",
  date: "2026-03-15",
  status: "Active",
  matterId: "matter-1",
  ...overrides,
});

describe("ALOA Court Mode matter and hearing selection", () => {
  it("partitions court dates, omits cancelled and unrelated events, and uses the next adjourned date", () => {
    const matter = makeMatter({ nextAdjournedDate: "2026-03-20" });
    const result = getCourtHearings(matter, [
      makeEvent({ id: "past", date: "2026-03-01", title: "Previous mention" }),
      makeEvent({ id: "next", date: "2026-03-15" }),
      makeEvent({ id: "cancelled", date: "2026-03-18", status: "Cancelled" }),
      makeEvent({ id: "other-matter", matterId: "matter-2", date: "2026-03-12" }),
    ], "2026-03-10");

    expect(result.previousHearing?.id).toBe("past");
    expect(result.upcomingHearings.map(({ date }) => date)).toEqual(["2026-03-15", "2026-03-20"]);
  });

  it("lists active litigation and court matters in next-hearing order, excluding archived matters", () => {
    const result = getCourtModeMatters([
      makeMatter({ id: "later", title: "Later hearing", nextAdjournedDate: "2026-04-20" }),
      makeMatter({ id: "soon", title: "Soon hearing", nextAdjournedDate: "2026-03-12" }),
      makeMatter({ id: "archived", title: "Archived case", status: MatterStatus.Archived }),
      makeMatter({
        id: "property",
        title: "Property file",
        type: MatterType.RealEstate,
        court: "",
      }),
    ], [], "2026-03-10");

    expect(result.map(({ matter }) => matter.id)).toEqual(["soon", "later"]);
  });

  // ROUND 57 (owner spec 2026-12-09, court-mode visibility chunk): a matter
  // with case/litigation details belongs in Court Mode even when NO voice
  // note has ever been recorded — the predicate now accepts every
  // case-detail signal (contentious types incl. Family Law / Employment,
  // division, judge, parties, next-hearing date, appeal-chain links), not
  // just suit number / court / hearings.
  it("surfaces case-detail matters with no voice note, no suit number and no court (parties/judge only)", () => {
    const result = getCourtModeMatters(
      [
        // Family Law file with parties + a presiding judge but NO suit
        // number and NO court value — previously invisible in Court Mode.
        makeMatter({
          id: "family-parties",
          title: "Nwosu custody",
          type: MatterType.FamilyLaw,
          court: "",
          suitNumber: "",
          presidingJudge: "Hon. Justice Adeyemi",
        }),
        // Employment file with only a judicial division recorded.
        makeMatter({
          id: "employment-division",
          title: "Olabisi dismissal",
          type: MatterType.EmploymentLabor,
          court: "",
          suitNumber: "",
          judicialDivision: "Ikeja",
          presidingJudge: "",
        }),
        // A purely transactional matter with no case details stays out.
        makeMatter({
          id: "quiet-transactional",
          title: "Quiet conveyance",
          type: MatterType.RealEstate,
          court: "",
          suitNumber: "",
          judicialDivision: "",
          presidingJudge: "",
          parties: [],
        }),
      ],
      [],
      "2026-03-10",
    );

    expect(result.map(({ matter }) => matter.id)).toEqual([
      "family-parties",
      "employment-division",
    ]);
  });

  it("appellate matters (Court of Appeal / Supreme Court files) appear in Court Mode via their appeal links", () => {
    const result = getCourtModeMatters(
      [
        // An appeal whose only case-detail signal is its OWN Appeal No and
        // its originating-matter link (court value not set yet).
        makeMatter({
          id: "appeal-no-court",
          title: "Appeal — Okafor v Bank Ltd",
          type: MatterType.Other,
          court: "",
          suitNumber: "",
          appealNumber: "CA/L/123/2026",
          parentMatterId: "hc-1",
        }),
      ],
      [],
      "2026-03-10",
    );
    expect(result.map(({ matter }) => matter.id)).toEqual(["appeal-no-court"]);
  });

  it("hasCaseDetails accepts every case-detail signal (the shared roster predicate)", () => {
    expect(hasCaseDetails(makeMatter({ type: MatterType.CivilLitigation }))).toBe(true);
    expect(hasCaseDetails(makeMatter({ type: MatterType.CriminalDefense }))).toBe(true);
    expect(hasCaseDetails(makeMatter({ type: MatterType.FamilyLaw }))).toBe(true);
    expect(hasCaseDetails(makeMatter({ type: MatterType.EmploymentLabor }))).toBe(true);
    expect(hasCaseDetails(makeMatter({ suitNumber: "FHC/L/CS/2024" }))).toBe(true);
    expect(hasCaseDetails(makeMatter({ court: "Magistrate Court" }))).toBe(true);
    // A LONE judicial division (every other case signal cleared — makeMatter
    // defaults type CivilLitigation + court "High Court" + division "Lagos")
    // does NOT qualify.
    expect(
      hasCaseDetails(
        makeMatter({
          type: MatterType.Other,
          court: "",
          suitNumber: "",
          parties: [],
          presidingJudge: "",
          courtRoom: "",
        }),
      ),
    ).toBe(false);
    expect(hasCaseDetails(makeMatter({ presidingJudge: "Hon. J. Adeyemi" }))).toBe(true);
    expect(hasCaseDetails(makeMatter({ courtRoom: "Court 4" }))).toBe(true);
    expect(hasCaseDetails(makeMatter({ parties: [{ id: "p", name: "A", role: "Claimant" }] }))).toBe(true);
    expect(hasCaseDetails(makeMatter({ nextAdjournedDate: "2026-03-20" }))).toBe(true);
    expect(hasCaseDetails(makeMatter({ appealNumber: "CA/L/123/2026" }))).toBe(true);
    expect(hasCaseDetails(makeMatter({ parentMatterId: "hc-1" }))).toBe(true);
    expect(hasCaseDetails(makeMatter({ type: MatterType.Other }), 3)).toBe(true); // hearing events
    // Nothing at all: a quiet transactional file.
    expect(
      hasCaseDetails(
        makeMatter({
          type: MatterType.Other,
          court: "",
          suitNumber: "",
          parties: [],
          presidingJudge: "",
          courtRoom: "",
        }),
      ),
    ).toBe(false);
  });
});

describe("ALOA Court Mode live endorsement draft", () => {
  it("replaces the automatic transcript as it grows without duplicating earlier words", () => {
    const first = mergeLiveTranscriptDraft("", "", "", "The matter was called", false);
    const second = mergeLiveTranscriptDraft(first.draft, "", first.previousTranscript, "The matter was called and adjourned", false);

    expect(second.draft).toBe("The matter was called and adjourned");
  });

  it("appends new transcript to manual edits instead of overwriting them", () => {
    const result = mergeLiveTranscriptDraft(
      "The matter was called.\n\nCounsel appeared",
      "",
      "The matter was called",
      "The matter was called and adjourned",
      true,
    );

    expect(result.draft).toBe("The matter was called.\n\nCounsel appeared\n\nand adjourned");
  });
});
