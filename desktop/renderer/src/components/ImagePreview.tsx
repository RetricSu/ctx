import React, { useRef } from "react";
import type { ReactElement } from "react";
import { X } from "lucide-react";

export function ImagePreview(props: {
  src: string;
  name: string;
  className?: string;
  onError?(): void;
}): ReactElement {
  const dialogRef = useRef<HTMLDialogElement>(null);

  const openPreview = () => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  };

  return (
    <>
      <button
        className={["image-preview-trigger", props.className].filter(Boolean).join(" ")}
        type="button"
        aria-label={`View ${props.name}`}
        title={`View ${props.name}`}
        onClick={openPreview}
      >
        <img src={props.src} alt={props.name} onError={props.onError} />
      </button>
      <dialog
        className="image-lightbox"
        ref={dialogRef}
        aria-label={`Preview of ${props.name}`}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
      >
        <div className="image-lightbox-content">
          <button
            className="image-lightbox-close"
            type="button"
            aria-label="Close image preview"
            title="Close image preview"
            onClick={() => dialogRef.current?.close()}
          >
            <X size={18} />
          </button>
          <img src={props.src} alt={props.name} />
          <p title={props.name}>{props.name}</p>
        </div>
      </dialog>
    </>
  );
}
