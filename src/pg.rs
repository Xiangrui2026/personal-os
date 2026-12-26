//! Pooled PostgreSQL access. A closure owns one driver-managed transaction.
//! Keep synchronous document and encryption code off async executor workers.
use crate::Status;
use r2d2_postgres::{
    PostgresConnectionManager,
    postgres::{
        self, NoTls,
        types::{FromSqlOwned, ToSql},
    },
};
use std::{
    cell::{Cell, RefCell},
    env,
    sync::OnceLock,
};
pub type Result<T> = anyhow::Result<T>;
type Pool = r2d2::Pool<PostgresConnectionManager<NoTls>>;
static POOL: OnceLock<Pool> = OnceLock::new();
pub struct Db {
    pool: Pool,
    schema: String,
}
fn blocking<T: Send>(f: impl FnOnce() -> T + Send) -> T {
    match tokio::runtime::Handle::try_current().map(|h| h.runtime_flavor()) {
        Ok(tokio::runtime::RuntimeFlavor::MultiThread) => tokio::task::block_in_place(f),
        Ok(_) => std::thread::scope(|s| s.spawn(f).join().expect("database worker")),
        Err(_) => f(),
    }
}
impl Db {
    pub fn open(scope: &str) -> Result<Self> {
        blocking(|| {
            let dev = cfg!(debug_assertions) && scope != "production";
            let url = env::var(if dev {
                "TEST_DATABASE_URL"
            } else {
                "OS_DATABASE_URL"
            })?;
            let pool = match POOL.get() {
                Some(p) => p.clone(),
                None => {
                    let manager = PostgresConnectionManager::new(url.parse()?, NoTls);
                    let pool = r2d2::Pool::builder()
                        .max_size(6)
                        .min_idle(Some(0))
                        .build(manager)?;
                    POOL.get_or_init(|| pool).clone()
                }
            };
            let mut client = pool.get()?;
            let schema = if dev {
                let schema = if scope == "fresh" {
                    format!("test_{:032x}", rand::random::<u128>())
                } else {
                    scope.into()
                };
                anyhow::ensure!(
                    schema.starts_with("test_")
                        && schema.len() <= 60
                        && schema
                            .bytes()
                            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
                );
                let mut tx = client.transaction()?;
                tx.batch_execute(&format!(
                    "CREATE SCHEMA IF NOT EXISTS {schema}; SET LOCAL search_path TO {schema}"
                ))?;
                if !tx
                    .query_one("SELECT to_regclass('migration_guard') IS NOT NULL", &[])?
                    .get::<_, bool>(0)
                {
                    tx.batch_execute(include_str!("../postgres/001_schema.sql"))?;
                }
                tx.commit()?;
                schema
            } else {
                anyhow::ensure!(client.query_one("SELECT current_database()='personal_os' AND EXISTS (SELECT 1 FROM public.migration_guard WHERE app='os' AND version=1 AND verified)",&[])?.get::<_,bool>(0),"Unverified Personal OS database");
                "public".into()
            };
            Ok(Self { pool, schema })
        })
    }

    pub fn run<T: Send>(
        &self,
        f: impl FnOnce(&Connection) -> Result<T> + Send,
    ) -> crate::db::Result<T> {
        blocking(|| -> Result<T> {
            let mut client = self.pool.get()?;
            let mut tx = client.transaction()?;
            if self.schema != "public" {
                tx.batch_execute(&format!("SET LOCAL search_path TO {}", self.schema))?;
            }
            let conn = Connection {
                tx: RefCell::new(tx),
                commit: Cell::new(true),
            };
            let out = f(&conn)?;
            if conn.commit.get() {
                conn.tx.into_inner().commit()?;
            } else {
                conn.tx.into_inner().rollback()?;
            }
            Ok(out)
        })
        .map_err(|e| {
            // Never log values or the server's diagnostic detail.
            eprintln!(
                "database error {}",
                e.downcast_ref::<postgres::Error>()
                    .and_then(|e| e.code())
                    .map_or("local", |c| c.code())
            );
            Status::INTERNAL_SERVER_ERROR
        })
    }
}
pub struct Connection<'a> {
    tx: RefCell<postgres::Transaction<'a>>,
    commit: Cell<bool>,
}
pub struct Write<'a, 'b>(&'a Connection<'b>);
impl<'a> std::ops::Deref for Write<'_, 'a> {
    type Target = Connection<'a>;
    fn deref(&self) -> &Self::Target {
        self.0
    }
}
impl Write<'_, '_> {
    pub fn commit(self) -> Result<()> {
        self.0.commit.set(true);
        Ok(())
    }
}
type Args<'a> = &'a [&'a (dyn ToSql + Sync)];
impl<'a> Connection<'a> {
    /// Quota checks, compound updates and legacy early exits must be atomic.
    pub fn write(&self) -> Result<Write<'_, 'a>> {
        self.tx
            .borrow_mut()
            .query_one("SELECT pg_advisory_xact_lock(80412)", &[])?;
        self.commit.set(false);
        Ok(Write(self))
    }
    pub fn execute(&self, sql: &str, args: Args) -> Result<u64> {
        Ok(self.tx.borrow_mut().execute(sql, args)?)
    }
    pub fn query_row<T>(
        &self,
        sql: &str,
        args: Args,
        f: impl FnOnce(&Row) -> Result<T>,
    ) -> Result<T> {
        let row = self.tx.borrow_mut().query_opt(sql, args)?.ok_or(Absent)?;
        f(&Row(row))
    }
    pub fn prepare(&self, sql: &str) -> Result<Statement<'_, 'a>> {
        let stmt = self.tx.borrow_mut().prepare(sql)?;
        Ok(Statement { conn: self, stmt })
    }
}
pub struct Statement<'a, 'b> {
    conn: &'a Connection<'b>,
    stmt: postgres::Statement,
}
impl Statement<'_, '_> {
    pub fn execute(&mut self, args: Args) -> Result<u64> {
        Ok(self.conn.tx.borrow_mut().execute(&self.stmt, args)?)
    }
    pub fn query(&mut self, args: Args) -> Result<impl Iterator<Item = Row> + use<>> {
        Ok(self
            .conn
            .tx
            .borrow_mut()
            .query(&self.stmt, args)?
            .into_iter()
            .map(Row))
    }
    pub fn query_map<T>(
        &mut self,
        args: Args,
        mut f: impl FnMut(&Row) -> Result<T>,
    ) -> Result<impl Iterator<Item = Result<T>>> {
        Ok(self.query(args)?.map(move |row| f(&row)))
    }
}
#[derive(Debug)]
struct Absent;
impl std::fmt::Display for Absent {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("row absent")
    }
}
impl std::error::Error for Absent {}
pub trait OptionalExtension<T> {
    fn optional(self) -> Result<Option<T>>;
}
impl<T> OptionalExtension<T> for Result<T> {
    fn optional(self) -> Result<Option<T>> {
        match self {
            Ok(v) => Ok(Some(v)),
            Err(e) if e.is::<Absent>() => Ok(None),
            Err(e) => Err(e),
        }
    }
}
pub struct Row(postgres::Row);
impl Row {
    pub fn get<T: ReadColumn>(&self, i: usize) -> Result<T> {
        T::read(&self.0, i)
    }
}
pub trait ReadColumn: Sized {
    fn read(row: &postgres::Row, i: usize) -> Result<Self>;
}
fn decode<T: FromSqlOwned>(row: &postgres::Row, i: usize) -> Result<T> {
    Ok(row.try_get(i)?)
}
macro_rules! native {
    ($($t:ty),+) => { $(impl ReadColumn for $t {fn read(r:&postgres::Row,i:usize)->Result<Self>{decode(r,i)}})+ };
}
native!(i64, bool, String, Vec<u8>, Option<String>, Option<i64>);
impl ReadColumn for u32 {
    fn read(r: &postgres::Row, i: usize) -> Result<Self> {
        Ok(decode::<i64>(r, i)?.try_into()?)
    }
}
pub use postgres::types::ToSql as Parameter;
// Use PostgreSQL BIGINT for all page counts, sizes and timestamps (never OID).
pub trait Bind {
    fn param(&self) -> impl Parameter + Sync;
}
impl Bind for u32 {
    fn param(&self) -> impl Parameter + Sync {
        i64::from(*self)
    }
}
impl Bind for i32 {
    fn param(&self) -> impl Parameter + Sync {
        i64::from(*self)
    }
}
impl Bind for Option<u32> {
    fn param(&self) -> impl Parameter + Sync {
        self.map(i64::from)
    }
}
impl Bind for [u8; 32] {
    fn param(&self) -> impl Parameter + Sync {
        self.as_slice()
    }
}
macro_rules! borrowed {
    ($($t:ty),+) => { $(impl Bind for $t {fn param(&self)->impl Parameter+Sync {self}})+ };
}
borrowed!(
    i64,
    bool,
    String,
    Vec<u8>,
    Option<String>,
    Option<i64>,
    Option<bool>,
    &str,
    &[u8],
    &String,
    &Vec<u8>,
    Option<&str>
);
macro_rules! params {
    ($($v:expr),* $(,)?)=>{&[$(&crate::pg::Bind::param(&$v) as &(dyn crate::pg::Parameter+Sync)),*]}
}
pub(crate) use params;
