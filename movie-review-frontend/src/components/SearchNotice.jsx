/**
 * Why a search or a catalogue card opened nothing. Fixed to the viewport,
 * because the control that was pressed can be far from the top of the page.
 */
export default function SearchNotice({ search }) {
  if (!search.error) return null;
  return (
    <div className="search-notice" role="alert">
      <p>{search.error}</p>
      <button type="button" onClick={search.clearError}>Dismiss</button>
    </div>
  );
}
