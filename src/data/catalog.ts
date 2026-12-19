import { newId, type Queryable } from "../db/db.ts";
import type { Product, Supplier } from "./types.ts";

const P_COLS = "p.sku, p.name, p.unit, p.price, p.cost, p.stock, p.min_stock, p.supplier_id, s.name as supplier_name, p.updated_at";

export function listProducts(q: Queryable, search = ""): Promise<Product[]> {
  return q.query<Product>(
    `select ${P_COLS} from products p left join suppliers s on s.id = p.supplier_id
      where $1 = '' or p.name ilike '%' || $1 || '%' or p.sku ilike '%' || $1 || '%'
      order by p.name limit 500`,
    [search.trim()],
  );
}

export async function getProduct(q: Queryable, sku: string): Promise<Product | undefined> {
  return (await q.query<Product>(`select ${P_COLS} from products p left join suppliers s on s.id = p.supplier_id where p.sku = $1`, [sku]))[0];
}

export function lowStock(q: Queryable): Promise<Product[]> {
  return q.query<Product>(
    `select ${P_COLS} from products p left join suppliers s on s.id = p.supplier_id
      where p.stock < p.min_stock order by (p.min_stock - p.stock) desc`,
  );
}

export interface ProductInput {
  sku: string;
  name: string;
  unit: string;
  price: number;
  cost: number;
  stock: number;
  minStock: number;
  supplierId: string | null;
}

export async function createProduct(q: Queryable, p: ProductInput): Promise<Product> {
  await q.query(
    "insert into products (sku, name, unit, price, cost, stock, min_stock, supplier_id) values ($1,$2,$3,$4,$5,$6,$7,$8)",
    [p.sku.trim().toUpperCase(), p.name.trim(), p.unit.trim(), p.price, p.cost, p.stock, p.minStock, p.supplierId],
  );
  return (await getProduct(q, p.sku.trim().toUpperCase()))!;
}

export async function updateProduct(q: Queryable, sku: string, p: Omit<ProductInput, "sku" | "stock">): Promise<Product | undefined> {
  await q.query(
    "update products set name=$2, unit=$3, price=$4, cost=$5, min_stock=$6, supplier_id=$7, updated_at=now() where sku=$1",
    [sku, p.name.trim(), p.unit.trim(), p.price, p.cost, p.minStock, p.supplierId],
  );
  return getProduct(q, sku);
}

export async function adjustStock(q: Queryable, sku: string, delta: number): Promise<Product | undefined> {
  await q.query("update products set stock = stock + $2, updated_at = now() where sku = $1", [sku, delta]);
  return getProduct(q, sku);
}

export function listSuppliers(q: Queryable): Promise<Supplier[]> {
  return q.query<Supplier>("select id, name, phone, email from suppliers order by name");
}

export async function getSupplier(q: Queryable, id: string): Promise<Supplier | undefined> {
  return (await q.query<Supplier>("select id, name, phone, email from suppliers where id = $1", [id]))[0];
}

export async function createSupplier(q: Queryable, s: Omit<Supplier, "id">): Promise<Supplier> {
  const id = newId("SUP");
  await q.query("insert into suppliers (id, name, phone, email) values ($1,$2,$3,$4)", [id, s.name.trim(), s.phone, s.email]);
  return (await getSupplier(q, id))!;
}

export async function updateSupplier(q: Queryable, id: string, s: Omit<Supplier, "id">): Promise<Supplier | undefined> {
  await q.query("update suppliers set name=$2, phone=$3, email=$4 where id=$1", [id, s.name.trim(), s.phone, s.email]);
  return getSupplier(q, id);
}
