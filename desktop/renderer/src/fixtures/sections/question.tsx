import { QuestionPrompt } from "../../components/Conversation.js";
import type { FixtureSection } from "../types.js";
import { noop } from "../shared.js";

export const section: FixtureSection = {
  id: "question",
  title: "Question prompt",
  component: "QuestionPrompt",
  files: ["Conversation.tsx"],
  fixtures: [
    {
      id: "options",
      title: "Single choice",
      note: "pick one option",
      width: 520,
      render: () => (
        <QuestionPrompt
          request={{
            requestId: "q-fixture-1",
            sessionId: "s-fixture",
            questions: [
              {
                id: "scope",
                header: "Scope",
                question: "Which part of the onboarding flow should I change?",
                options: [
                  { label: "Welcome screen", description: "Copy and layout of the first-run dialog" },
                  { label: "Project picker", description: "Recent projects list and pinning" },
                  { label: "Both", description: "Keep the two screens consistent" },
                ],
              },
            ],
          }}
          busy={false}
          onSubmit={noop}
        />
      ),
    },
    {
      id: "multi-custom",
      title: "Multi choice + other",
      note: "checkboxes with a custom answer",
      width: 520,
      render: () => (
        <QuestionPrompt
          request={{
            requestId: "q-fixture-2",
            sessionId: "s-fixture",
            questions: [
              {
                id: "channels",
                header: "Channels",
                question: "Where should the release notes go?",
                multiple: true,
                custom: true,
                options: [
                  { label: "CHANGELOG.md", description: "Append under Unreleased" },
                  { label: "GitHub Release", description: "Draft notes on the tag" },
                ],
              },
            ],
          }}
          busy={false}
          onSubmit={noop}
        />
      ),
    },
    {
      id: "freeform",
      title: "Free-form answer",
      note: "text input, no options",
      width: 520,
      render: () => (
        <QuestionPrompt
          request={{
            requestId: "q-fixture-3",
            sessionId: "s-fixture",
            questions: [
              { id: "name", header: "Naming", question: "What should the new command be called?", options: [] },
            ],
          }}
          busy={false}
          onSubmit={noop}
        />
      ),
    },
  ],
};
