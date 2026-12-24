import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { siteVideo } from '../data/siteVideo';
import './SiteVideo.css';

// A tall screen this narrow gets the 9:16 cut. A phone on its side does not.
const PHONE = '(max-width: 640px) and (orientation: portrait)';

const PlayMark = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
    <path d="M7 4.5v15l12-7.5z" fill="currentColor" />
  </svg>
);

/**
 * A small poster on the home page; the video plays in a dialog over it.
 *
 * `button` draws a plain button in place of the poster, for the hero: the
 * poster itself is below the first screen.
 *
 * Playing in a dialog lets each cut be as large as the screen allows without
 * moving the catalogues. The cut is chosen when the visitor presses play and
 * there is no video element before that, so one file is requested.
 */
export default function SiteVideo({ button = false }) {
  const { base, seconds, about } = siteVideo;
  const [cut, setCut] = useState(null);
  const [failed, setFailed] = useState(false);
  const aboutId = useId();
  const dialogRef = useRef(null);
  const videoRef = useRef(null);
  const tabbed = useRef(false);
  const pausedBefore = useRef(false);
  const pressedOutside = useRef(false);

  if (!seconds) return null;

  const open = () => {
    // Rendered before this handler returns: browsers allow sound only while
    // they still count play() as part of the visitor's press.
    flushSync(() => {
      setFailed(false);
      setCut(window.matchMedia(PHONE).matches ? 'phone' : 'wide');
    });
    tabbed.current = false;
    dialogRef.current.showModal();
    videoRef.current.focus();
    // If the browser refuses to start it, the controls are there to press. A
    // file that does not load is reported by onError.
    videoRef.current.play().catch(() => {});
  };

  // With the video focused, Space pauses in Chrome but scrolls the page in
  // Safari. Stop the scroll, and pause here only if the browser has not. After
  // Tab the player's own buttons can have the focus: their key presses also
  // arrive here as the video's, and Space is left to press the button.
  const onKey = (event) => {
    const video = videoRef.current;
    if (event.key === 'Tab') tabbed.current = true;
    if (event.key !== ' ' || tabbed.current) return;
    event.preventDefault();
    if (event.type === 'keydown') {
      if (!event.repeat) pausedBefore.current = video.paused;
    } else if (video.paused === pausedBefore.current) {
      if (video.paused) video.play().catch(() => {});
      else video.pause();
    }
  };

  const close = () => dialogRef.current.close();

  return (
    <section className={button ? undefined : 'site-video'}>
      {button ? (
        <button type="button" className="hero-video" onClick={open} aria-haspopup="dialog">
          <PlayMark />
          Watch how it works <span>({seconds} seconds)</span>
        </button>
      ) : (
        <button type="button" className="site-video__open" onClick={open} aria-haspopup="dialog">
          <span className="site-video__poster">
            <img
              src={`${base}/wide.webp`}
              width="1280"
              height="720"
              loading="lazy"
              decoding="async"
              alt=""
              onError={(event) => {
                event.currentTarget.style.visibility = 'hidden';
              }}
            />
            <PlayMark />
          </span>
          <span>
            <b>See what CineInfinity does</b>
            <span className="site-video__length">{seconds} seconds, with music</span>
          </span>
        </button>
      )}

      <dialog
        ref={dialogRef}
        className="site-video__dialog"
        aria-label="CineInfinity video"
        aria-describedby={aboutId}
        onClose={() => setCut(null)}
        // A press that starts on the video and ends beside it also arrives here
        // as a click on the dialog, so where it started decides.
        onPointerDown={(event) => {
          pressedOutside.current = event.target === dialogRef.current;
        }}
        onClick={(event) => {
          if (event.target === dialogRef.current && pressedOutside.current) close();
        }}
      >
        <p id={aboutId} hidden>
          {about}
        </p>
        {cut && (
          <div className="site-video__stage" data-cut={cut}>
            <button type="button" className="site-video__close" onClick={close}>
              Close
            </button>
            <video
              ref={videoRef}
              src={`${base}/${cut}.mp4`}
              poster={`${base}/${cut}.webp`}
              controls
              playsInline
              preload="none"
              tabIndex={0}
              aria-label="CineInfinity video"
              onKeyDown={onKey}
              onKeyUp={onKey}
              onError={() => setFailed(true)}
            />
            {failed && (
              <p className="site-video__failed" role="alert">
                The video did not load. Close this and try again.
              </p>
            )}
          </div>
        )}
      </dialog>
    </section>
  );
}
