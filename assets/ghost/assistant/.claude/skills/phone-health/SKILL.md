---
name: phone-health
description: Connects the Health app of an iPhone with the home page. Use when the user wants steps, sleep or pulse on the home page, or when the health line there is empty or old.
---

# Health from the iPhone

A computer cannot read Apple Health. A shortcut on the iPhone writes a small file into iCloud Drive every day, and the home page reads it. Nothing leaves the user's own iCloud.

The file is `iCloud Drive/Assistant/health.json`, or `health.json` in the Shortcuts folder of iCloud Drive when the shortcut can only write there. On Windows this needs the app "iCloud for Windows" with iCloud Drive switched on:

```json
{
  "exportedAt": "2026-05-04T07:00:00+02:00",
  "days": [
    {
      "day": "2026-05-04",
      "steps": 8123,
      "sleepMinutes": 431,
      "restingHeartRate": 58,
      "activeEnergyKcal": 512
    }
  ]
}
```

Every value may be missing. Numbers in the phone's own style ("8.123", "7 h 11 min") are understood.

Walk the user through it one step at a time, in their language, and wait for each step:

1. Shortcuts app, new shortcut called "Health to computer".
2. "Find Health Samples": Steps, Start Date is today, group by day. Then "Calculate Statistics": Sum. The same for Active Energy, and Resting Heart Rate with Average.
3. Sleep: "Find Health Samples": Sleep, value Asleep, Start Date is in the last 1 day, then the sum of Duration.
4. "Text" with the JSON above, the variables put in, `Current Date` in ISO 8601 for `exportedAt` and as `yyyy-MM-dd` for `day`.
5. "Save File": iCloud Drive, folder `Assistant`, name `health.json`, overwrite if the file exists, do not ask where.
6. Run it once and allow Health and Files. Then Automation, a time of day in the morning, "Run Immediately".

Afterwards check that the file arrived (`ls -l ~/Library/Mobile\ Documents/com~apple~CloudDocs/Assistant/`) and that it is valid JSON. Say what you see.
