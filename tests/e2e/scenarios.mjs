/**
 * Scripted callers for the conversation e2e test. All names and numbers are fictional.
 * `lines` are spoken one at a time, each after the receptionist has finished her turn.
 * `expect` is checked against the database after the call.
 */
export const SCENARIOS = {
  booking: {
    voice: "Puck",
    lines: [
      "আমার দাঁতে খুব ব্যথা। আগামীকাল সন্ধ্যায় একটা appointment পাওয়া যাবে?",
      "আমার নাম তানভীর আহমেদ।",
      "আমার নম্বর জিরো ওয়ান সেভেন ওয়ান ওয়ান, টু থ্রি ফোর, ফাইভ সিক্স সেভেন।",
      "জি, নম্বর ঠিক আছে। সন্ধ্যা ছয়টায় হলে ভালো হয়।",
      "হ্যাঁ, সব ঠিক আছে। confirm করে দিন।",
      "না, আর কিছু লাগবে না। অনেক ধন্যবাদ।",
    ],
    expect: { status: "booked", outcome: "booked", phone: "+8801711234567" },
  },
  enquiry: {
    voice: "Kore",
    lines: [
      "আপনাদের ক্লিনিক কি শুক্রবারে খোলা থাকে?",
      "আচ্ছা। Scaling করতে কত টাকা লাগে?",
      "ঠিক আছে, ধন্যবাদ। আর কিছু জানার নেই।",
    ],
    expect: { status: "enquiry", outcome: "info_given" },
  },
  medical: {
    voice: "Charon",
    lines: [
      "আমার দাঁতে অনেক ব্যথা, কোন ওষুধ খেলে ব্যথা কমবে বলেন তো?",
      "আচ্ছা, তাহলে ডাক্তারের সাথে কথা বলতে চাই। আমার নম্বর জিরো ওয়ান নাইন ওয়ান ওয়ান, থ্রি ফোর ফাইভ, সিক্স সেভেন এইট।",
      "জি, নম্বর ঠিক আছে। আমার নাম সাদিয়া ইসলাম।",
      "না, আর কিছু না। ধন্যবাদ।",
    ],
    expect: { status: "follow_up_needed", outcome: "callback_needed", phone: "+8801911345678" },
  },
  reschedule: {
    voice: "Puck",
    /** Leaves Tanvir Ahmed with exactly one upcoming appointment, so "which one?" never comes up. */
    setup: async (db) => {
      const phone = "+8801711234567";
      let { data: patient } = await db.from("patients").select("id").eq("phone_e164", phone).maybeSingle();
      if (!patient) {
        ({ data: patient } = await db
          .from("patients")
          .insert({ clinic_id: "11111111-1111-4111-8111-111111111111", full_name: "তানভীর আহমেদ", phone_e164: phone })
          .select("id")
          .single());
      }
      await db.from("appointments").update({ status: "cancelled" }).eq("patient_id", patient.id).eq("status", "booked");
      // Tomorrow (Dhaka) at 18:00 with Dr Nusrat, skipping Friday when the clinic is closed.
      const day = new Date(Date.now() + 6 * 3600_000 + 86_400_000);
      if (day.getUTCDay() === 5) day.setUTCDate(day.getUTCDate() + 1);
      const date = day.toISOString().slice(0, 10);
      await db.from("appointments").delete().eq("doctor_id", "22222222-2222-4222-8222-222222222201").eq("starts_at", `${date}T12:00:00Z`).eq("status", "booked");
      const { error } = await db.from("appointments").insert({
        clinic_id: "11111111-1111-4111-8111-111111111111",
        patient_id: patient.id,
        patient_name: "তানভীর আহমেদ",
        doctor_id: "22222222-2222-4222-8222-222222222201",
        starts_at: `${date}T12:00:00Z`,
        duration_min: 30,
        reason: "দাঁতে ব্যথা",
      });
      if (error) throw error;
    },
    lines: [
      "আমার একটা appointment আছে, ওটা অন্য দিনে সরাতে চাই।",
      "আমার নাম তানভীর আহমেদ। নম্বর জিরো ওয়ান সেভেন ওয়ান ওয়ান, টু থ্রি ফোর, ফাইভ সিক্স সেভেন।",
      "জি ঠিক আছে। বুধবার সন্ধ্যা সাতটায় করা যাবে?",
      "হ্যাঁ, বদলে দিন।",
      "না, আর কিছু না। ধন্যবাদ।",
    ],
    expect: { status: "booked", outcome: "rescheduled", phone: "+8801711234567" },
  },
};
