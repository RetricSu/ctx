import type { ReactElement } from "react";
import { NotificationToast } from "./Notification.js";

export function AcceptanceMergeSetupNotice(props: {
  projectName: string;
  onConfigure(): void;
  onDismiss(): void;
}): ReactElement {
  return (
    <NotificationToast
      tone="warning"
      label="First delivery accepted · merge is off"
      title={props.projectName}
      message="Accept keeps isolated task changes on their branches. Enable merge in Acceptance check to update the primary checkout."
      onDismiss={props.onDismiss}
      actions={<>
        <button className="button-secondary" type="button" onClick={props.onDismiss}>Keep branches separate</button>
        <button className="button-primary" type="button" onClick={props.onConfigure}>Configure merge</button>
      </>}
    />
  );
}
