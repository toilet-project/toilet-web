import styles from './HomeList.module.css'

export function HomeListHeader({ subject, value }: { subject: string; value: string }) {
  return <div className={styles.columns}>
    <span>No.</span><span>{subject}</span><span>{value}</span>
  </div>
}
