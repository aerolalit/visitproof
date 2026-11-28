export type ItemType = "Radio" | "Checkbox" | "Image" | "Freetext" | "Signature" | "Title" | "Description" | string;

export type Part = { id: string; text: string; description?: string };

export type Condition = {
  action: "show" | "hide";
  condition: { type: "partFilled"; filled: boolean; itemId: string; partId: string };
};

/** One checklist item, flattened. Block and segment conditions are inherited in `conditions`. */
export type FlatItem = {
  id: string;
  type: ItemType;
  title: string;
  description: string;
  required: boolean;
  parts: Part[];
  blockIndex: number;
  blockName: string;
  segmentName: string;
  conditions: Condition[];
};

export type Segment = { timeSeconds: number; speaker: string; text: string };
export type Transcript = { meetingName: string; segments: Segment[] };

export type Photo = { file: string; path: string };

export type Status = "filled" | "missing" | "conflict" | "needs_human" | "not_applicable";

export type Evidence =
  | { kind: "quote"; segmentIndex: number; timeSeconds: number; quote: string }
  | { kind: "photo"; file: string; note: string; box?: [number, number, number, number] };

export type ItemResult = {
  itemId: string;
  status: Status;
  /** Radio and Checkbox: selected part ids. Image: part id mapping lives in `images`. */
  partIds: string[];
  text: string;
  images: { partId: string; file: string }[];
  confidence: number;
  note: string;
  evidence: Evidence[];
};

export type Flag = { level: "high" | "medium" | "low"; text: string; itemIds: string[]; evidence: Evidence[] };

/** An answer proposed by one source, before reconciliation. */
export type Candidate = {
  itemId: string;
  source: "transcript" | "photo";
  partIds: string[];
  text: string;
  notApplicable: boolean;
  confidence: number;
  note: string;
  evidence: Evidence[];
};

export type PhotoAnalysis = {
  file: string;
  usable: boolean;
  issues: string[];
  description: string;
  slots: { itemId: string; partId: string; confidence: number; box?: [number, number, number, number] }[];
  candidates: Candidate[];
  flags: Flag[];
};

export type VisitResult = {
  meetingName: string;
  items: ItemResult[];
  flags: Flag[];
  photos: PhotoAnalysis[];
  droppedQuotes: number;
  timings: Record<string, number>;
  tokens: number;
};
