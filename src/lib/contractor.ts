
import type { WorkKind } from "@/lib/work";

const CONTRACTOR_KINDS = [
  "mechanic",
  "auto_electrician",
  "parts_supplier",
  "panel_beater",
  "tyre",
  "towing",
  "other",
] as const;

type ContractorKind = (typeof CONTRACTOR_KINDS)[number];

function isContractorKind(v: string): v is ContractorKind {
  return (CONTRACTOR_KINDS as readonly string[]).includes(v);
}

/**
 * The tailored default for one contractor kind. `focusKinds` are the work-request kinds
 * this trade primarily handles (the dashboard's default filter + highlighted focus
 * chips); `showParts` surfaces a parts-catalogue shortcut for suppliers/mechanics;
 * `taglineKey` is the per-kind subheading under the dashboard title.
 */
export type ContractorView = {
  kind: ContractorKind;
  focusKinds: WorkKind[];
  showParts: boolean;
  taglineKey: string;
};

const ALL_KINDS: WorkKind[] = ["repair", "service", "quote", "inspection", "parts", "other"];

const CONTRACTOR_VIEWS: Record<ContractorKind, ContractorView> = {
  mechanic: {
    kind: "mechanic",
    focusKinds: ["repair", "service", "inspection"],
    showParts: true,
    taglineKey: "contractor.tagline.mechanic",
  },
  auto_electrician: {
    kind: "auto_electrician",
    focusKinds: ["repair", "service", "inspection"],
    showParts: true,
    taglineKey: "contractor.tagline.auto_electrician",
  },
  parts_supplier: {
    kind: "parts_supplier",
    focusKinds: ["parts", "quote"],
    showParts: true,
    taglineKey: "contractor.tagline.parts_supplier",
  },
  panel_beater: {
    kind: "panel_beater",
    focusKinds: ["repair", "quote"],
    showParts: false,
    taglineKey: "contractor.tagline.panel_beater",
  },
  tyre: {
    kind: "tyre",
    focusKinds: ["repair", "service", "parts"],
    showParts: true,
    taglineKey: "contractor.tagline.tyre",
  },
  towing: {
    kind: "towing",
    focusKinds: ["repair", "other"],
    showParts: false,
    taglineKey: "contractor.tagline.towing",
  },
  other: {
    kind: "other",
    focusKinds: ALL_KINDS,
    showParts: false,
    taglineKey: "contractor.tagline.other",
  },
};

/** Resolve the tailored view for a workshop kind (unknown → the generic "other" view). */
export function contractorView(kind: string | null | undefined): ContractorView {
  return isContractorKind(kind ?? "") ? CONTRACTOR_VIEWS[kind as ContractorKind] : CONTRACTOR_VIEWS.other;
}
