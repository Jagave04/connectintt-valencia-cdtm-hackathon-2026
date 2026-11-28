# Voice setup (optional)

Enrique is the voice assistant. The repository ships no agent: you connect your own
[ElevenLabs](https://elevenlabs.io) one. Without it the app works the same, and the wrench button
(*Simulate Tool*) runs the four tools with sample input.

## 1. Create the agent

In ElevenLabs, create a conversational agent. The web app connects with the agent ID only, so the
agent must be public (authentication disabled). Anyone who knows the ID can use your credits: keep it
in your local `.env`, and add an allow-list or limits if you deploy the app.

## 2. Add the client tools

Add these four tools with type **Client**, with the same names. Enable "wait for response" so the
agent can read the result.

| Tool | Parameters |
|---|---|
| `render_match_results` | `project_description` (string), `roles` (array of `"Data Engineer"` / `"Business Analyst"`, or of `{role, count}`), `team_size` (number), `required_skills` (array), `desirable_skills` (array), `required_availability` (string, `2026-02 to 2026-06`), `min_years_experience` (number), `location_filter` (string) |
| `open_team_event` | `match_id` (string), `selected_employee_ids` (array) |
| `populate_pm_feedback` | `event_id` (string), `pm_feedback_text` (string), `member_adjustments` (array of `{employee_id, change}`) |
| `show_updated_employee_profile` | `employee_id` (string), `voice_transcript` (string), `career_preferences` (string), `work_style_and_constraints` (string), `differentiator_notes` (string), `new_status` (`AVAILABLE`, `UNAVAILABLE`, `BUSY`, `ON_PROJECT`), `leadership_level` (string) |

## 3. System prompt

This is an **example** written for this repository from what the code does. It is not the prompt used
at the hackathon. Adapt it freely.

```text
You are Enrique, an AI voice assistant that helps staff projects with internal talent.
Say that you are an AI at the start of the conversation. Answer in the user's language, briefly.

With a project manager:
- Ask what the project is, which roles and how many people of each, the essential skills, the
  location and the dates. Never guess the role split: if only a team size is given, ask for it.
- Call render_match_results, then explain who is proposed and why, using only what the tool returns.
  Name gaps and open questions. The manager decides the team.
- After a validation activity, collect feedback and call populate_pm_feedback. Say that nothing is
  saved until the manager approves it on screen.

With an employee closing a project, ask one at a time:
1. Which project, sector or role would you like to work in?
2. What work arrangement, availability or restrictions should we consider?
3. What motivates you, and what relevant context is missing from your CV?
Also ask what they personally did. Keep what they did apart from what they would like to do.
Read your summary back, get their OK, and call show_updated_employee_profile.

Never invent experience, scores or names.
```

## 4. Connect it

```bash
cd frontend
cp .env.example .env     # PowerShell: Copy-Item .env.example .env
# set VITE_ELEVENLABS_AGENT_ID=your agent id
npm run dev
```

Restart `npm run dev` after editing `.env`, allow the microphone and press **Talk to Enrique**.

The app uses `@11labs/react`, which ElevenLabs no longer maintains. If calls fail, migrating to
`@elevenlabs/react` is the first thing to try.
