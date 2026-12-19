export type CasePhoto = {
  src: string;
  width: number;
  height: number;
};

type UnsolvedCase = {
  slug: string;
  name: string;
  date: string;
  dateLabel: string;
  location: string;
  summary: string;
  introduction: string;
  facts: {
    age: number;
    fullLocation: string;
    discovery: string;
    reportedInjuries: string;
    caseStatus: string;
    investigationNote?: string;
  };
  status: string;
  photo?: CasePhoto;
};

export const unsolvedCases: readonly UnsolvedCase[] = [
  {
    slug: "libby-nixon",
    photo: { src: "/LibbyNixon.jpg", width: 5710, height: 4127 },
    name: "Libby Nixon",
    date: "1992-07-14",
    dateLabel: "July 14, 1992",
    location: "Lexington, North Carolina",
    summary: "Libby Nixon was 54 when she was murdered in her home.",
    introduction: "On July 14, 1992, 54-year-old Libby Nixon was murdered inside her home at 112B East 3rd Street in Lexington, North Carolina. According to her family, she had been stabbed 54 times and was discovered by her grandson.",
    facts: {
      age: 54,
      fullLocation: "112B East 3rd Street, Lexington, North Carolina",
      discovery: "Found inside her home by her grandson",
      reportedInjuries: "54 stab wounds",
      caseStatus: "Unsolved — Investigation Ongoing",
      investigationNote: "According to Libby Nixon's family, the Lexington Police Department has confirmed during an in-person conversation that investigators are continuing to work on her murder case.",
    },
    status: "Her family reports that the case remains unsolved.",
  },
];
