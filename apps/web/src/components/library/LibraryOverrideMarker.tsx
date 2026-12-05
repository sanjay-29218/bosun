import { CheckIcon, LayersIcon } from "lucide-react";
import { useGT } from "gt-react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/**
 * Where a project-scoped library field's value comes from: the project's override, or the
 * machine-wide library. The popover lists both, the one in effect ticked.
 */
export function LibraryOverrideMarker({
  overridden,
  projectValue,
  machineValue,
  machineLabel,
}: {
  readonly overridden: boolean;
  readonly projectValue: string;
  readonly machineValue: string;
  readonly machineLabel: string;
}) {
  const gt = useGT();
  const summary = overridden
    ? gt`Overridden for this project`
    : gt`Inherited from ${{ environment: machineLabel }}`;
  const layers = [
    {
      key: "project",
      label: gt({ context: "settings layer" })`Project`,
      value: overridden ? projectValue : gt`Inherits`,
      effective: overridden,
    },
    { key: "machine", label: gt`All projects`, value: machineValue, effective: !overridden },
  ];
  return (
    <Popover>
      <SharedTooltipTrigger
        render={
          <PopoverTrigger
            render={
              <Button
                size="icon-micro"
                variant="ghost-muted"
                aria-label={gt`${{ overrideSummary: summary }}. Show where this value comes from`}
              />
            }
          />
        }
        label={summary}
      >
        <LayersIcon className={cn("size-3", overridden && "text-primary")} />
      </SharedTooltipTrigger>
      <PopoverPopup align="start" width="md" padding="none">
        <ol role="list" className="px-3 py-2.5 text-sm">
          {layers.map((layer) => (
            <li
              key={layer.key}
              className={cn(
                "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-md px-2 py-1",
                layer.effective && "bg-foreground/[0.06]",
              )}
            >
              <span
                className={cn(
                  "min-w-0 truncate",
                  layer.effective ? "font-medium text-foreground" : "text-muted-foreground",
                )}
              >
                {layer.label}
              </span>
              <span
                className={cn(
                  "flex items-center gap-1.5",
                  layer.effective ? "text-foreground" : "text-muted-foreground",
                )}
              >
                <span className="max-w-40 truncate">{layer.value}</span>
                {layer.effective ? (
                  <CheckIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
                ) : (
                  <span aria-hidden className="size-3.5 shrink-0" />
                )}
              </span>
            </li>
          ))}
        </ol>
      </PopoverPopup>
    </Popover>
  );
}
