import type { ReactElement, SVGProps } from "react";

type IconProps = Omit<SVGProps<SVGSVGElement>, "viewBox"> & { size?: number };

function Icon({ size = 18, children, ...props }: IconProps): ReactElement {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height={size}
      viewBox="0 0 24 24"
      width={size}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.75"
      {...props}
    >
      {children}
    </svg>
  );
}

export function SidebarIcon(props: IconProps): ReactElement {
  return <Icon {...props}><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9 4v16" /></Icon>;
}

export function SearchIcon(props: IconProps): ReactElement {
  return <Icon {...props}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></Icon>;
}

export function BellIcon(props: IconProps): ReactElement {
  return <Icon {...props}><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 8h18c0-1-3-1-3-8" /><path d="M10 21h4" /></Icon>;
}

export function EditIcon(props: IconProps): ReactElement {
  return <Icon {...props}><path d="M12 20H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h7" /><path d="m16.5 3.5 4 4L11 17l-4 1 1-4Z" /></Icon>;
}

export function FolderIcon(props: IconProps): ReactElement {
  return <Icon {...props}><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v7A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5Z" /></Icon>;
}

export function LaptopIcon(props: IconProps): ReactElement {
  return <Icon {...props}><rect x="4" y="4" width="16" height="12" rx="2" /><path d="M2 19h20" /></Icon>;
}

export function BranchIcon(props: IconProps): ReactElement {
  return <Icon {...props}><circle cx="6" cy="5" r="2" /><circle cx="18" cy="7" r="2" /><circle cx="6" cy="19" r="2" /><path d="M6 7v10M8 10h4a6 6 0 0 0 6-1" /></Icon>;
}

export function PlusIcon(props: IconProps): ReactElement {
  return <Icon {...props}><path d="M12 5v14M5 12h14" /></Icon>;
}

export function ChevronDownIcon(props: IconProps): ReactElement {
  return <Icon {...props}><path d="m8 10 4 4 4-4" /></Icon>;
}

export function ChevronRightIcon(props: IconProps): ReactElement {
  return <Icon {...props}><path d="m10 8 4 4-4 4" /></Icon>;
}

export function ArrowUpIcon(props: IconProps): ReactElement {
  return <Icon {...props}><path d="m7 11 5-5 5 5M12 6v12" /></Icon>;
}

export function StopIcon(props: IconProps): ReactElement {
  return <Icon {...props}><rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor" stroke="none" /></Icon>;
}

export function ShieldIcon(props: IconProps): ReactElement {
  return <Icon {...props}><path d="M12 3 5 6v5c0 4.8 2.9 8.1 7 10 4.1-1.9 7-5.2 7-10V6Z" /><path d="m9.5 12 1.7 1.7 3.6-4" /></Icon>;
}

export function SparkIcon(props: IconProps): ReactElement {
  return <Icon {...props}><path d="m12 3 1.4 4.1L17.5 8.5l-4.1 1.4L12 14l-1.4-4.1-4.1-1.4 4.1-1.4Z" /><path d="m18.5 14 .7 2.3 2.3.7-2.3.7-.7 2.3-.7-2.3-2.3-.7 2.3-.7Z" /></Icon>;
}

export function CheckIcon(props: IconProps): ReactElement {
  return <Icon {...props}><path d="m5 12 4 4L19 6" /></Icon>;
}

export function AlertIcon(props: IconProps): ReactElement {
  return <Icon {...props}><path d="M10.3 4.4 2.8 18a2 2 0 0 0 1.8 3h14.8a2 2 0 0 0 1.8-3L13.7 4.4a2 2 0 0 0-3.4 0Z" /><path d="M12 9v4M12 17h.01" /></Icon>;
}

export function RefreshIcon(props: IconProps): ReactElement {
  return <Icon {...props}><path d="M20 7v5h-5" /><path d="M4 17v-5h5" /><path d="M6.1 8.2A7 7 0 0 1 18.7 7M5.3 17A7 7 0 0 0 17.9 15.8" /></Icon>;
}

export function CloseIcon(props: IconProps): ReactElement {
  return <Icon {...props}><path d="m7 7 10 10M17 7 7 17" /></Icon>;
}

export function CtxMark({ size = 58, ...props }: IconProps): ReactElement {
  return (
    <svg aria-hidden="true" fill="none" height={size} viewBox="0 0 64 54" width={size} {...props}>
      <path d="M18 44c-7.2 0-13-5.8-13-13 0-5.6 3.5-10.4 8.5-12.2C15.1 10.9 22 5 30.2 5c8.7 0 15.9 6.7 16.7 15.2C53.4 21.5 58 27.2 58 34c0 7.7-6.3 14-14 14H25" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="m27 20 5 8-5 9M37 37h8" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
