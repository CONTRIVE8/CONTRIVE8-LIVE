import { act } from "react";
import { createRoot, Root } from "react-dom/client";

// Tell React we are in a test environment so act() works without warnings.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Minimal hook-testing helper built on React's own APIs, so tests don't need
 * an extra dependency. API mirrors the common renderHook shape.
 */
export function renderHook<Result, Props>(
  hook: (props: Props) => Result,
  options: { initialProps?: Props; wrapper?: React.ComponentType<{ children: React.ReactNode }> } = {},
) {
  const Wrapper = options.wrapper ?? (({ children }: { children: React.ReactNode }) => <>{children}</>);
  const result = { current: undefined as unknown as Result };
  const container = document.createElement("div");
  let root: Root | null = createRoot(container);

  function Probe({ props }: { props: Props }) {
    result.current = hook(props);
    return null;
  }

  act(() => {
    root!.render(<Wrapper><Probe props={options.initialProps as Props} /></Wrapper>);
  });

  return {
    result,
    rerender(props?: Props) {
      act(() => {
        root!.render(<Wrapper><Probe props={props as Props} /></Wrapper>);
      });
    },
    unmount() {
      act(() => {
        root?.unmount();
      });
      root = null;
    },
  };
}

export { act };
