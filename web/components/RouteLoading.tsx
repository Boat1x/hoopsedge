import styles from './RouteLoading.module.css';

export default function RouteLoading({ label = 'Loading your workspace…' }: { label?: string }) {
  return <section className={styles.loading} aria-label="Loading page">
    <p role="status">{label}</p>
    <div className={styles.cards} aria-hidden="true">{[0, 1, 2, 3].map(id => <div key={id}><span/><span/><span/></div>)}</div>
  </section>;
}
