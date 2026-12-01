import { describe, expect, it } from "vitest";
import { fakeContext } from "@/lib/clinic/testing/fake-repo";
import { CALL_START_SIGNAL } from "./config";
import { buildSystemPrompt } from "./prompt";

describe("buildSystemPrompt", () => {
  // 14 Nov 2026 16:00 in Dhaka, a Saturday.
  const prompt = buildSystemPrompt(fakeContext, new Date("2026-11-14T10:00:00Z"));

  it("tells the model today's Dhaka date, weekday and time so relative dates resolve", () => {
    expect(prompt).toContain("আজ শনিবার, 2026-11-14");
    expect(prompt).toContain("16:00");
  });

  it("rolls the date over at Dhaka midnight, not UTC midnight", () => {
    expect(buildSystemPrompt(fakeContext, new Date("2026-11-14T18:30:00Z"))).toContain("আজ রবিবার, 2026-11-15");
  });

  it("keeps the rules learned from listening tests", () => {
    expect(prompt).toContain("কলকাতার উচ্চারণ বা শব্দ নয়");
    expect(prompt).toContain('"ডাক্তার বাবু" কখনো নয়');
    expect(prompt).toContain("Banglish");
    expect(prompt).toContain("দুঃখিত, ঠিক শুনতে পাইনি, আরেকবার বলবেন?");
  });

  it("describes the greeting instead of scripting it word for word", () => {
    // Regression: with the greeting quoted verbatim, the Live model sometimes returned the
    // transcript of the greeting but no audio at all (found by the integration test).
    expect(prompt).not.toContain("থেকে মিতু বলছি। কীভাবে সাহায্য করতে পারি?");
    expect(prompt).toContain("সালাম দিয়ে");
  });

  it("does not put the reply to a salam next to the greeting, where the model blended them", () => {
    // Medical e2e: the greeting came out as "আসসালামু আসসালামু ওয়ালাইকুম".
    const greetingStep = prompt.split(/\r?\n/).find((line) => line.startsWith("1. "))!;
    expect(greetingStep).not.toContain("ওয়ালাইকুম");
  });

  it("calls tools straight away instead of announcing them first", () => {
    // Medical e2e: the agent said "কলব্যাকের ব্যবস্থা করছি" and ended its turn without calling the tool,
    // after the prompt had told it to say "একটু দেখছি" before every tool call.
    expect(prompt).not.toContain("টুল ডাকার আগে ছোট করে বলো");
    expect(prompt).toContain("কোনো কাজ করব বলার আগেই টুলটা ডাকো");
  });

  it("opens with salam when the call-start signal arrives, never by echoing it", () => {
    // Regression (browser e2e): the agent opened with the same word the client used to start the call.
    expect(prompt).toContain(CALL_START_SIGNAL);
    expect(prompt).toContain("\"আসসালামু আলাইকুম\" বলে সালাম দিয়ে");
    expect(CALL_START_SIGNAL).not.toMatch(/হ্যালো|hello/i);
  });

  it("does not make the patient do the receptionist's job", () => {
    // Regression (conversation e2e): the agent asked a patient with toothache which service and
    // which doctor they wanted, and stacked several questions into one turn.
    expect(prompt).toContain("কোন সেবা লাগবে তা রোগীকে জিজ্ঞেস করবে না");
    expect(prompt).toContain("ডাক্তার বেছে নিতে বলবে না");
    expect(prompt).toContain("এক উত্তরে একটাই প্রশ্ন");
  });

  it("hands over to a person instead of pushing a booking, and actually hangs up", () => {
    // Regression (medical e2e): the caller asked to speak to a doctor and gave a number; the agent
    // kept offering an appointment, read back a 12-digit number, and never ended the call.
    expect(prompt).toContain("ডাক্তার বা ক্লিনিকের কারও সাথে কথা বলতে চাইলে");
    expect(prompt).toContain("অ্যাপয়েন্টমেন্ট নিতে জোর করবে না");
    expect(prompt).toContain("ঠিক ১১টা অঙ্ক");
    expect(prompt).toContain("end_call না ডাকলে লাইন কাটে না");
  });

  it("addresses callers the Bangladeshi way", () => {
    expect(prompt).toContain('"দাদা", "দিদি", "আপু", "ভাইয়া" বলবে না');
  });

  it("fixes what the first real calls showed", () => {
    // Real call 1: "আপনার নামটা একটু tell করবেন?" - an English verb forced into a Bangla sentence.
    expect(prompt).toContain("ইংরেজি ক্রিয়াপদ");
    // Real call 2: the caller had to ask "did you get my name?" because it was never repeated back.
    expect(prompt).toContain("নাম শোনার সাথে সাথে নামটা বলে মিলিয়ে নাও");
    // Production e2e: the model spoke its own English working notes aloud.
    expect(prompt).toContain("নিজের চিন্তা, নোট বা ব্যাখ্যা মুখে বলবে না");
    // Real call 2: a root canal was booked without its service code, so no fee or preparation was given.
    expect(prompt).toContain("সেবাটা স্পষ্ট হলে তার কোড");
    expect(prompt).toContain("caller_confirmed");
  });

  it("ends with a short recap of the rules the model most often breaks", () => {
    const recap = prompt.slice(prompt.lastIndexOf("# সবচেয়ে জরুরি"));
    expect(recap.length).toBeLessThan(900);
    for (const rule of ["একটাই প্রশ্ন", "ডাক্তার", "হ্যাঁ", "বাংলায়", "end_call"]) expect(recap).toContain(rule);
  });

  it("tells the agent to ask for the booking name before looking anything up", () => {
    expect(prompt).toContain("ফোন নম্বর আর কার নামে বুক করা হয়েছিল");
  });

  it("never claims a lookup or change happened without the tool, and does not confirm twice", () => {
    // Reschedule e2e: the agent said it had found the appointment without calling find_appointments,
    // then asked for confirmation a second time after the caller had already said yes.
    expect(prompt).toContain("টুল ok: true না দেওয়া পর্যন্ত বলবে না");
    expect(prompt).toContain("খুঁজে পেয়েছি");
    expect(prompt).toContain("একবার হ্যাঁ বললেই");
  });

  it("keeps the safety rules", () => {
    expect(prompt).toContain("চিকিৎসা পরামর্শ দেবে না");
    expect(prompt).toContain("বানিয়ে বলবে না");
  });

  it("asks for digit-by-digit phone read-back and confirmation before booking", () => {
    expect(prompt).toContain("একটা একটা করে অঙ্ক");
    expect(prompt).toContain('"হ্যাঁ" বললে তবেই');
  });

  it("gives the clinic's real details from the database, so the agent has nothing to invent", () => {
    expect(prompt).toContain("ঢাকা ডেন্টাল কেয়ার");
    expect(prompt).toContain("বাড়ি ১২, রোড ৭, ধানমন্ডি, ঢাকা");
    expect(prompt).toContain("লেকের পাশের মসজিদের উল্টো দিকে।");
    expect(prompt).toContain("ডা. নুসরাত জাহান (জেনারেল ডেন্টিস্ট্রি)");
    expect(prompt).toContain("স্কেলিং [scaling]: ২০০০ টাকা");
    expect(prompt).toContain("ব্রাশ করে আসবেন।");
    expect(prompt).toContain("ক্যাশ, বিকাশ, কার্ড।");
  });

  it("states opening hours per day and that Friday is closed", () => {
    expect(prompt).toContain("শুক্রবার: বন্ধ");
    expect(prompt).toContain("রবিবার: সকাল ১০টা থেকে রাত ৯টা");
  });

  it("tells the agent when to use each tool", () => {
    for (const tool of ["check_availability", "book_appointment", "find_appointments", "reschedule_appointment", "cancel_appointment", "request_callback", "end_call"]) {
      expect(prompt).toContain(tool);
    }
    expect(prompt).toContain("time_spoken");
  });
});
