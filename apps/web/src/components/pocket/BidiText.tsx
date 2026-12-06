import React from "react";

const LATIN_PAREN_RE = /(\([A-Za-z0-9][^()]*\))/g;

/**
 * Isolates Latin parenthetical segments (e.g. "(HMG-CoA Reductase Inhibitor)")
 * inside RTL Persian text so line wrapping never inverts parentheses.
 */
export const BidiText: React.FC<{ text: string }> = ({ text }) => {
  if (!LATIN_PAREN_RE.test(text)) {
    return <>{text}</>;
  }

  // Reset regex state after .test()
  LATIN_PAREN_RE.lastIndex = 0;
  const parts = text.split(LATIN_PAREN_RE);

  return (
    <>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <bdi key={idx} dir="ltr" className="[unicode-bidi:isolate]">
            {part}
          </bdi>
        ) : (
          <React.Fragment key={idx}>{part}</React.Fragment>
        ),
      )}
    </>
  );
};
