import logoUrl from '../assets/civisense-logo.png';

export function Header() {
  return (
    <header>
      <div className="brand">
        <img className="brand-logo" src={logoUrl} alt="CiviSense" />
        <div className="brand-divider" aria-hidden="true" />
        <div className="brand-text">
          <h1>CiviSense- Crowd Monitoring System</h1>
          <p className="venue">Platform Hall</p>
        </div>
      </div>
    </header>
  );
}
