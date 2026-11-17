import { MessagesSquare } from "lucide-react";
import { NotificationToast } from "../../components/Notification.js";
import { AcceptanceMergeSetupNotice } from "../../components/AcceptanceMergeSetupNotice.js";
import type { FixtureSection } from "../types.js";
import { noop } from "../shared.js";

export const section: FixtureSection = {
  id: "acceptance-toast",
  title: "Notifications",
  component: "NotificationToast",
  files: ["Notification.tsx"],
  fixtures: [
    {
      id: "merge-setup-light",
      title: "First acceptance · light",
      note: "merge is not configured; persistent setup prompt",
      frame: "toast",
      render: () => (
        <div className="notification-center">
          <AcceptanceMergeSetupNotice projectName="New project" onConfigure={noop} onDismiss={noop} />
        </div>
      ),
    },
    {
      id: "merge-setup-dark",
      title: "First acceptance · dark",
      note: "merge is not configured; persistent setup prompt",
      frame: "toast",
      theme: "dark",
      render: () => (
        <div className="notification-center">
          <AcceptanceMergeSetupNotice projectName="New project" onConfigure={noop} onDismiss={noop} />
        </div>
      ),
    },
    {
      id: "check-failed",
      title: "Check failed",
      note: "other task",
      frame: "toast",
      render: () => (
        <div className="notification-center">
          <NotificationToast
            tone="danger"
            label="Acceptance check failed"
            title="Improve acceptance-fail notifications with task + actions"
            message="Check command exited 1."
            onDismiss={noop}
            actions={<>
              <button className="button-secondary" type="button" onClick={noop}>Open task</button>
              <button className="button-primary" type="button" onClick={noop}><MessagesSquare size={13} />Send to Agent</button>
            </>}
          />
        </div>
      ),
    },
    {
      id: "blocker",
      title: "Delivery blocked",
      note: "fingerprint",
      frame: "toast",
      render: () => (
        <div className="notification-center">
          <NotificationToast
            tone="danger"
            label="Delivery wasn't accepted"
            title="Ship context review"
            message="Worktree changed after the last delivery review. Run delivery review again."
            onDismiss={noop}
            actions={<>
              <button className="button-secondary" type="button" onClick={noop}>Open task</button>
              <button className="button-primary" type="button" onClick={noop}><MessagesSquare size={13} />Send to Agent</button>
            </>}
          />
        </div>
      ),
    },
    {
      id: "sending",
      title: "Sending",
      note: "Send to Agent in flight",
      frame: "toast",
      render: () => (
        <div className="notification-center">
          <NotificationToast
            tone="danger"
            label="Acceptance check failed"
            title="Improve acceptance-fail notifications with task + actions"
            message="Check command exited 1."
            onDismiss={noop}
            actions={<>
              <button className="button-secondary" type="button" onClick={noop}>Open task</button>
              <button className="button-primary" type="button" disabled onClick={noop}><MessagesSquare size={13} />Send to Agent</button>
            </>}
          />
        </div>
      ),
    },
    {
      id: "agent-question",
      title: "Agent question",
      note: "preview with Open task action",
      frame: "toast",
      render: () => (
        <div className="notification-center">
          <NotificationToast
            tone="info"
            icon="question"
            label="Agent question"
            title="Database schema migration"
            message="Should we create a dedicated reminders module?"
            onDismiss={noop}
            actions={<button className="button-primary" type="button" onClick={noop}>Open task</button>}
          />
        </div>
      ),
    },
    {
      id: "notice-toast",
      title: "Notice toast",
      note: "auto-dismissing message",
      frame: "toast",
      render: () => (
        <div className="notification-center">
          <NotificationToast
            message="Saved product.deterministic-core."
            onDismiss={noop}
          />
        </div>
      ),
    },
  ],
};
