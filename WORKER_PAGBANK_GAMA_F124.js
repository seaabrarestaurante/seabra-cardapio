import {B,c,corsOrigin,J,key,pad,PRIMARY_ORIGIN,t} from "./src/shared/http.js";
import {DESTINATIONS as O,PAGBANK_API as P} from "./src/config/restaurant.js";
import {billingCnpj,billingCnpjDisplay,billingKey} from "./src/domains/billing/helpers.js";
// Publicação de correção: preservar os itens dos pedidos no D1 e nas telas internas.
const A=[PRIMARY_ORIGIN];
let INIT_STAGE="idle";

async function T(e){
  if(!e.ORDER_DB)throw Error("Binding ORDER_DB nao configurado.");
  INIT_STAGE="app_settings";
  await e.ORDER_DB.prepare("CREATE TABLE IF NOT EXISTS app_settings(setting_key TEXT PRIMARY KEY,value_json TEXT NOT NULL,updated_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
  INIT_STAGE="ready";
}

async function ensureOrdersSchema(e){
    const db=e.ORDER_DB;
    INIT_STAGE="orders_schema";
    const info=await db.prepare("PRAGMA table_info(orders)").all(),cols=new Set((info.results||[]).map(x=>x.name));
    if(!cols.size)throw Error("Tabela orders nao encontrada no D1.");
    const defs=[
      ["room_production_release_required","INTEGER"," NOT NULL DEFAULT 0"],["room_production_released_at_utc","TEXT",""],
      ["scheduled_day","TEXT",""],["scheduled_time","TEXT",""],["scheduled_started_at_utc","TEXT",""],
      ["scheduled_pix_required","INTEGER"," NOT NULL DEFAULT 0"],["scheduled_request_id","TEXT",""],["scheduled_request_hash","TEXT",""],
      ["production_started_at_utc","TEXT",""],["ready_at_utc","TEXT",""],["paid_at_utc","TEXT",""],["delivered_at_utc","TEXT",""],
      ["record_state","TEXT"," DEFAULT 'active'"],["edit_count","INTEGER"," NOT NULL DEFAULT 0"],["last_edit_at_utc","TEXT",""],
      ["cancelled_at_utc","TEXT",""],["cancelled_by","TEXT",""],["cancel_reason","TEXT",""],
      ["inactivated_at_utc","TEXT",""],["inactivated_by","TEXT",""],["inactive_reason","TEXT",""],
      ["customer_phone","TEXT",""],["destination_meta_json","TEXT",""],["weather_json","TEXT",""],
      ["fiscal_requested","INTEGER"," NOT NULL DEFAULT 0"],["fiscal_status","TEXT"," DEFAULT 'nao_solicitada'"],["fiscal_json","TEXT",""],
      ["delivery_items_json","TEXT"," DEFAULT '{}'"],["payment_allocations_json","TEXT"," DEFAULT '[]'"],["payment_paid_cents","INTEGER"," NOT NULL DEFAULT 0"],
      ["complimentary_value_cents","INTEGER"," NOT NULL DEFAULT 0"],["complimentary_cost_cents","INTEGER"," NOT NULL DEFAULT 0"],
      ["complimentary_at_utc","TEXT",""],["payment_note","TEXT",""],
      ["billing_company_key","TEXT",""],["billing_company_name","TEXT",""],["billing_company_cnpj","TEXT",""],
      ["billing_employee_key","TEXT",""],["billing_employee_name","TEXT",""],["billing_employee_code","TEXT",""],
      ["billing_status","TEXT"," DEFAULT 'nao_faturado'"],["billing_received_cents","INTEGER"," NOT NULL DEFAULT 0"],["billing_settled_at_utc","TEXT",""],
      ["billing_settled_by","TEXT",""],["billing_settlement_note","TEXT",""],
      ["billing_total_cents","INTEGER",""],["billing_discount_cents","INTEGER"," NOT NULL DEFAULT 0"],
      ["billing_pricing_mode","TEXT"," DEFAULT 'none'"],["billing_policy_snapshot_json","TEXT"," DEFAULT '{}'"],
      ["tracking_token","TEXT",""]
    ];
    for(const [n,ty,def] of defs)if(!cols.has(n))await db.prepare("ALTER TABLE orders ADD COLUMN "+n+" "+ty+def).run();
    await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_scheduled_request_id ON orders(scheduled_request_id) WHERE scheduled_request_id IS NOT NULL").run();
    await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_tracking_token ON orders(tracking_token) WHERE tracking_token IS NOT NULL AND tracking_token<>''").run();
    await db.prepare("CREATE TABLE IF NOT EXISTS order_archive (id INTEGER PRIMARY KEY AUTOINCREMENT,order_key TEXT NOT NULL,action TEXT NOT NULL,responsible_name TEXT NOT NULL,reason TEXT NOT NULL,snapshot_json TEXT NOT NULL,archived_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    await db.prepare("UPDATE orders SET record_state='active' WHERE record_state IS NULL OR record_state=''").run();
    INIT_STAGE="ready";
}

async function ensureQrSchema(e){
    const db=e.ORDER_DB;
    await db.prepare(`CREATE TABLE IF NOT EXISTS qr_accesses(
      access_id TEXT PRIMARY KEY,
      qr_code TEXT NOT NULL,
      access_origin TEXT NOT NULL DEFAULT '',
      accessed_day TEXT NOT NULL DEFAULT '',
      accessed_time TEXT NOT NULL DEFAULT '',
      first_accessed_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_accessed_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      access_count INTEGER NOT NULL DEFAULT 1
    )`).run();
    const info=await db.prepare("PRAGMA table_info(qr_accesses)").all();
    const cols=new Set((info.results||[]).map(x=>x.name));
    if(!cols.has("accessed_day"))await db.prepare("ALTER TABLE qr_accesses ADD COLUMN accessed_day TEXT NOT NULL DEFAULT ''").run();
    if(!cols.has("accessed_time"))await db.prepare("ALTER TABLE qr_accesses ADD COLUMN accessed_time TEXT NOT NULL DEFAULT ''").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_qr_accesses_code_day ON qr_accesses(qr_code,accessed_day)").run();
}

async function ensureCustomerSchema(e){
    const db=e.ORDER_DB;
    await db.prepare(`CREATE TABLE IF NOT EXISTS customer_profiles(
      phone_key TEXT PRIMARY KEY,
      phone_display TEXT NOT NULL DEFAULT '',
      customer_name TEXT NOT NULL DEFAULT '',
      first_order_day TEXT NOT NULL DEFAULT '',
      last_order_day TEXT NOT NULL DEFAULT '',
      first_order_at TEXT NOT NULL DEFAULT '',
      last_order_at TEXT NOT NULL DEFAULT '',
      orders_count INTEGER NOT NULL DEFAULT 0,
      spent_cents INTEGER NOT NULL DEFAULT 0,
      updated_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`).run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_customer_profiles_last_day ON customer_profiles(last_order_day)").run();
}

async function ensureBillingSchema(e){
    const db=e.ORDER_DB;
    await db.prepare(`CREATE TABLE IF NOT EXISTS billing_companies(
      company_key TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      cnpj TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      responsible TEXT NOT NULL DEFAULT '',
      code TEXT NOT NULL,
      discount_enabled INTEGER NOT NULL DEFAULT 0,
      discount_percent REAL NOT NULL DEFAULT 0,
      discount_scope TEXT NOT NULL DEFAULT 'none',
      discount_items_json TEXT NOT NULL DEFAULT '[]',
      pricing_mode TEXT NOT NULL DEFAULT 'none',
      fixed_meal_cents INTEGER NOT NULL DEFAULT 0,
      fixed_items_json TEXT NOT NULL DEFAULT '[]',
      company_menu_enabled INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`).run();
    await db.prepare(`CREATE TABLE IF NOT EXISTS billing_employees(
      employee_key TEXT PRIMARY KEY,
      company_key TEXT NOT NULL,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`).run();
    await db.prepare(`CREATE TABLE IF NOT EXISTS billing_settlements(
      settlement_key TEXT PRIMARY KEY,
      order_key TEXT NOT NULL,
      company_key TEXT NOT NULL,
      employee_key TEXT NOT NULL,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      settled_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      settled_by TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT '',
      fiscal_requested INTEGER NOT NULL DEFAULT 0,
      fiscal_status TEXT NOT NULL DEFAULT 'nao_solicitada',
      fiscal_json TEXT NOT NULL DEFAULT '{}'
    )`).run();
    await db.prepare(`CREATE TABLE IF NOT EXISTS billing_company_archive(
      archive_key TEXT PRIMARY KEY,
      company_key TEXT NOT NULL,
      name TEXT NOT NULL,
      cnpj TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      responsible TEXT NOT NULL DEFAULT '',
      code TEXT NOT NULL,
      archived_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      action TEXT NOT NULL DEFAULT 'excluida'
    )`).run();
    await db.prepare(`CREATE TABLE IF NOT EXISTS billing_employee_archive(
      archive_key TEXT PRIMARY KEY,
      employee_key TEXT NOT NULL,
      company_key TEXT NOT NULL,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      archived_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      action TEXT NOT NULL DEFAULT 'excluido'
    )`).run();
    const si=await db.prepare("PRAGMA table_info(billing_settlements)").all(),sc=new Set((si.results||[]).map(x=>x.name));
    for(const [name,type,def] of [['payment_method','TEXT'," NOT NULL DEFAULT ''"],['fiscal_requested','INTEGER',' NOT NULL DEFAULT 0'],['fiscal_status','TEXT'," NOT NULL DEFAULT 'nao_solicitada'"],['fiscal_json','TEXT'," NOT NULL DEFAULT '{}'"]])if(!sc.has(name)){
      try{await db.prepare('ALTER TABLE billing_settlements ADD COLUMN '+name+' '+type+def).run()}
      catch(error){if(!/duplicate column name/i.test(String(error?.message||error)))throw error}
    }
    const ci=await db.prepare("PRAGMA table_info(billing_companies)").all(),cc=new Set((ci.results||[]).map(x=>x.name));
    for(const [name,type,def] of [['discount_enabled','INTEGER',' NOT NULL DEFAULT 0'],['discount_percent','REAL',' NOT NULL DEFAULT 0'],['discount_scope','TEXT'," NOT NULL DEFAULT 'none'"],['discount_items_json','TEXT'," NOT NULL DEFAULT '[]'"],['pricing_mode','TEXT'," NOT NULL DEFAULT 'none'"],['fixed_meal_cents','INTEGER',' NOT NULL DEFAULT 0'],['fixed_items_json','TEXT'," NOT NULL DEFAULT '[]'"],['company_menu_enabled','INTEGER',' NOT NULL DEFAULT 0']])if(!cc.has(name)){
      try{await db.prepare('ALTER TABLE billing_companies ADD COLUMN '+name+' '+type+def).run()}
      catch(error){if(!/duplicate column name/i.test(String(error?.message||error)))throw error}
    }
    await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_companies_cnpj ON billing_companies(cnpj)").run();
    await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_companies_code ON billing_companies(code)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_billing_employees_company ON billing_employees(company_key,active,name)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_billing_orders_status ON orders(billing_status,day)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_billing_settlements_order ON billing_settlements(order_key,settled_at_utc)").run();
}


async function ensureCashSchema(e){
    const db=e.ORDER_DB;
    INIT_STAGE="cash_schema";
    await db.prepare("CREATE TABLE IF NOT EXISTS cash_items(item_key TEXT PRIMARY KEY,name TEXT NOT NULL,category TEXT NOT NULL DEFAULT 'Outros',price_cents INTEGER NOT NULL DEFAULT 0,active INTEGER NOT NULL DEFAULT 1,public_active INTEGER NOT NULL DEFAULT 1,updated_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    const ci=await db.prepare("PRAGMA table_info(cash_items)").all(),cols=new Set((ci.results||[]).map(x=>x.name));
    if(!cols.has("category"))await db.prepare("ALTER TABLE cash_items ADD COLUMN category TEXT NOT NULL DEFAULT 'Outros'").run();
    if(!cols.has("public_active"))await db.prepare("ALTER TABLE cash_items ADD COLUMN public_active INTEGER NOT NULL DEFAULT 1").run();

    const defs=[
      ["cerveja","Cerveja","Bebidas",1300],["agua-com-gas","Água com gás 500 ml","Bebidas",500],["agua-sem-gas","Água sem gás 500 ml","Bebidas",400],
      ["agua-15l","Água 1,5 L","Bebidas",800],["refrigerante","Refrigerante 350 ml","Bebidas",699],["cafe","Café","Bebidas",499],
      ["agua-coco","Água de coco","Bebidas",0],["energetico","Energético","Bebidas",0],["cocada","Cocada","Doces",0],["pe-de-moleque","Pé de moleque","Doces",0],
      ["bala","Bala","Doces",0],["escova-dente","Escova de dente","Limpeza pessoal",0],["pasta-dente","Pasta de dente","Limpeza pessoal",0],
      ["sabonete","Sabonete","Limpeza pessoal",0],["base-1","Carregador — Base 1","Informática",0],["base-2","Carregador — Base 2","Informática",0],
      ["cabo-iphone","Cabo para iPhone","Informática",0],["cabo-samsung","Cabo para Samsung","Informática",0]
    ];
    for(const x of defs)await db.prepare("INSERT OR IGNORE INTO cash_items(item_key,name,category,price_cents,active,public_active) VALUES(?,?,?,?,1,1)").bind(...x).run();
    INIT_STAGE="ready";
}

async function ensureMarketSchema(e){
    const db=e.ORDER_DB;
    INIT_STAGE="market_schema";
    await db.prepare("CREATE TABLE IF NOT EXISTS market_purchases(purchase_key TEXT PRIMARY KEY,source TEXT NOT NULL DEFAULT 'manual',supplier TEXT NOT NULL DEFAULT '',supplier_cnpj TEXT NOT NULL DEFAULT '',document_number TEXT NOT NULL DEFAULT '',purchase_date TEXT NOT NULL,purchase_time TEXT NOT NULL DEFAULT '',payment_method TEXT NOT NULL DEFAULT '',notes TEXT NOT NULL DEFAULT '',receipt_text TEXT NOT NULL DEFAULT '',total_cents INTEGER NOT NULL DEFAULT 0,created_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    await db.prepare("CREATE TABLE IF NOT EXISTS market_purchase_items(id INTEGER PRIMARY KEY AUTOINCREMENT,purchase_key TEXT NOT NULL,item_name TEXT NOT NULL,category TEXT NOT NULL DEFAULT 'Outros',quantity REAL NOT NULL DEFAULT 1,unit TEXT NOT NULL DEFAULT 'UN',weight_value REAL NOT NULL DEFAULT 0,weight_unit TEXT NOT NULL DEFAULT '',unit_price_cents INTEGER NOT NULL DEFAULT 0,total_cents INTEGER NOT NULL DEFAULT 0,created_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_market_purchase_date ON market_purchases(purchase_date)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_market_items_purchase ON market_purchase_items(purchase_key)").run();
    INIT_STAGE="ready";
}

async function ensureRecipeSchema(e){
    const db=e.ORDER_DB;
    INIT_STAGE="recipe_schema";
    await db.prepare("CREATE TABLE IF NOT EXISTS technical_recipes(product_key TEXT PRIMARY KEY,product_name TEXT NOT NULL,notes TEXT NOT NULL DEFAULT '',updated_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    await db.prepare("CREATE TABLE IF NOT EXISTS technical_recipe_items(id INTEGER PRIMARY KEY AUTOINCREMENT,product_key TEXT NOT NULL,ingredient_name TEXT NOT NULL,quantity REAL NOT NULL DEFAULT 0,unit TEXT NOT NULL DEFAULT '',custom_unit TEXT NOT NULL DEFAULT '',sort_order INTEGER NOT NULL DEFAULT 0,notes TEXT NOT NULL DEFAULT '',updated_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_recipe_items_product ON technical_recipe_items(product_key,sort_order,id)").run();
    INIT_STAGE="ready";
}

async function ensurePeopleSchema(e){
    const db=e.ORDER_DB;
    INIT_STAGE="people_schema";
    await db.prepare("CREATE TABLE IF NOT EXISTS staff_people(person_key TEXT PRIMARY KEY,name TEXT NOT NULL,whatsapp TEXT NOT NULL DEFAULT '',active INTEGER NOT NULL DEFAULT 1,notes TEXT NOT NULL DEFAULT '',created_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    await db.prepare("CREATE TABLE IF NOT EXISTS staff_people_tasks(task_key TEXT PRIMARY KEY,sector TEXT NOT NULL,phase TEXT NOT NULL,task_text TEXT NOT NULL,shift TEXT NOT NULL DEFAULT 'Almoço e Janta',responsibles_json TEXT NOT NULL DEFAULT '[]',active INTEGER NOT NULL DEFAULT 1,is_seed INTEGER NOT NULL DEFAULT 0,sort_order INTEGER NOT NULL DEFAULT 0,created_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_staff_people_tasks_shift ON staff_people_tasks(shift,sector,phase,sort_order)").run();
    INIT_STAGE="ready";
}

async function ensurePeopleDefaults(e){
  await ensurePeopleSchema(e);
    const db=e.ORDER_DB;
    const marker="__people_defaults_f23_ready";
    let done=await db.prepare("SELECT value_json FROM app_settings WHERE setting_key=?").bind(marker).first();
    if(done)return;

    const rows=[{"task_key":"pm-seed-001","sector":"Cozinha","phase":"Abertura e preparação","task_text":"Conferir a limpeza geral da cozinha.","shift":"Almoço e Janta","sort_order":1},{"task_key":"pm-seed-002","sector":"Cozinha","phase":"Abertura e preparação","task_text":"Higienizar bancadas e superfícies de trabalho.","shift":"Almoço e Janta","sort_order":2},{"task_key":"pm-seed-003","sector":"Cozinha","phase":"Abertura e preparação","task_text":"Verificar utensílios, panelas, pratos e equipamentos.","shift":"Almoço e Janta","sort_order":3},{"task_key":"pm-seed-004","sector":"Cozinha","phase":"Abertura e preparação","task_text":"Conferir funcionamento de fogão, geladeira, freezer e equipamentos.","shift":"Almoço e Janta","sort_order":4},{"task_key":"pm-seed-005","sector":"Cozinha","phase":"Abertura e preparação","task_text":"Verificar temperatura dos equipamentos de refrigeração.","shift":"Almoço e Janta","sort_order":5},{"task_key":"pm-seed-006","sector":"Cozinha","phase":"Abertura e preparação","task_text":"Conferir validade e conservação dos alimentos.","shift":"Almoço e Janta","sort_order":6},{"task_key":"pm-seed-007","sector":"Cozinha","phase":"Abertura e preparação","task_text":"Separar ingredientes necessários para o expediente.","shift":"Almoço e Janta","sort_order":7},{"task_key":"pm-seed-008","sector":"Cozinha","phase":"Abertura e preparação","task_text":"Lavar e higienizar verduras, frutas e legumes.","shift":"Almoço e Janta","sort_order":8},{"task_key":"pm-seed-009","sector":"Cozinha","phase":"Abertura e preparação","task_text":"Cortar e porcionar legumes e verduras.","shift":"Almoço e Janta","sort_order":9},{"task_key":"pm-seed-010","sector":"Cozinha","phase":"Abertura e preparação","task_text":"Separar e porcionar carnes e proteínas.","shift":"Almoço e Janta","sort_order":10},{"task_key":"pm-seed-011","sector":"Cozinha","phase":"Abertura e preparação","task_text":"Preparar arroz, feijão, acompanhamentos e molhos.","shift":"Almoço e Janta","sort_order":11},{"task_key":"pm-seed-012","sector":"Cozinha","phase":"Abertura e preparação","task_text":"Organizar ingredientes em recipientes identificados.","shift":"Almoço e Janta","sort_order":12},{"task_key":"pm-seed-013","sector":"Cozinha","phase":"Abertura e preparação","task_text":"Preparar a mise en place (pré-preparo dos pratos).","shift":"Almoço e Janta","sort_order":13},{"task_key":"pm-seed-014","sector":"Cozinha","phase":"Abertura e preparação","task_text":"Verificar embalagens para viagem e delivery.","shift":"Almoço e Janta","sort_order":14},{"task_key":"pm-seed-015","sector":"Cozinha","phase":"Abertura e preparação","task_text":"Conferir produtos que precisam ser repostos.","shift":"Almoço e Janta","sort_order":15},{"task_key":"pm-seed-016","sector":"Cozinha","phase":"Produção e atendimento","task_text":"Receber e conferir comandas da cozinha.","shift":"Almoço e Janta","sort_order":16},{"task_key":"pm-seed-017","sector":"Cozinha","phase":"Produção e atendimento","task_text":"Preparar pratos executivos.","shift":"Almoço e Janta","sort_order":17},{"task_key":"pm-seed-018","sector":"Cozinha","phase":"Produção e atendimento","task_text":"Preparar hambúrgueres e sanduíches.","shift":"Almoço e Janta","sort_order":18},{"task_key":"pm-seed-019","sector":"Cozinha","phase":"Produção e atendimento","task_text":"Preparar cuscuz, tapiocas e omeletes.","shift":"Almoço e Janta","sort_order":19},{"task_key":"pm-seed-020","sector":"Cozinha","phase":"Produção e atendimento","task_text":"Preparar saladas e acompanhamentos.","shift":"Almoço e Janta","sort_order":20},{"task_key":"pm-seed-021","sector":"Cozinha","phase":"Produção e atendimento","task_text":"Preparar sucos, cafés e outras bebidas sob responsabilidade da cozinha.","shift":"Almoço e Janta","sort_order":21},{"task_key":"pm-seed-022","sector":"Cozinha","phase":"Produção e atendimento","task_text":"Montar os pratos conforme o padrão do restaurante.","shift":"Almoço e Janta","sort_order":22},{"task_key":"pm-seed-023","sector":"Cozinha","phase":"Produção e atendimento","task_text":"Conferir porções e quantidades dos ingredientes.","shift":"Almoço e Janta","sort_order":23},{"task_key":"pm-seed-024","sector":"Cozinha","phase":"Produção e atendimento","task_text":"Conferir ponto de preparo das carnes.","shift":"Almoço e Janta","sort_order":24},{"task_key":"pm-seed-025","sector":"Cozinha","phase":"Produção e atendimento","task_text":"Controlar o tempo de preparo dos pedidos.","shift":"Almoço e Janta","sort_order":25},{"task_key":"pm-seed-026","sector":"Cozinha","phase":"Produção e atendimento","task_text":"Comunicar indisponibilidade de produtos ao caixa.","shift":"Almoço e Janta","sort_order":26},{"task_key":"pm-seed-027","sector":"Cozinha","phase":"Produção e atendimento","task_text":"Organizar os pedidos por ordem e prioridade.","shift":"Almoço e Janta","sort_order":27},{"task_key":"pm-seed-028","sector":"Cozinha","phase":"Produção e atendimento","task_text":"Conferir pedidos antes de liberar.","shift":"Almoço e Janta","sort_order":28},{"task_key":"pm-seed-029","sector":"Cozinha","phase":"Produção e atendimento","task_text":"Embalar refeições para viagem e delivery.","shift":"Almoço e Janta","sort_order":29},{"task_key":"pm-seed-030","sector":"Cozinha","phase":"Produção e atendimento","task_text":"Identificar embalagens por pedido, quarto ou cliente.","shift":"Almoço e Janta","sort_order":30},{"task_key":"pm-seed-031","sector":"Cozinha","phase":"Produção e atendimento","task_text":"Evitar desperdícios durante o preparo.","shift":"Almoço e Janta","sort_order":31},{"task_key":"pm-seed-032","sector":"Cozinha","phase":"Produção e atendimento","task_text":"Repor ingredientes durante o expediente.","shift":"Almoço e Janta","sort_order":32},{"task_key":"pm-seed-033","sector":"Cozinha","phase":"Limpeza, estoque e fechamento","task_text":"Lavar pratos, copos, talheres, panelas e utensílios.","shift":"Almoço e Janta","sort_order":33},{"task_key":"pm-seed-034","sector":"Cozinha","phase":"Limpeza, estoque e fechamento","task_text":"Secar e guardar utensílios higienizados.","shift":"Almoço e Janta","sort_order":34},{"task_key":"pm-seed-035","sector":"Cozinha","phase":"Limpeza, estoque e fechamento","task_text":"Limpar fogão, chapas, bancadas e equipamentos.","shift":"Almoço e Janta","sort_order":35},{"task_key":"pm-seed-036","sector":"Cozinha","phase":"Limpeza, estoque e fechamento","task_text":"Higienizar pias e áreas de manipulação.","shift":"Almoço e Janta","sort_order":36},{"task_key":"pm-seed-037","sector":"Cozinha","phase":"Limpeza, estoque e fechamento","task_text":"Limpar pisos e ralos conforme rotina.","shift":"Almoço e Janta","sort_order":37},{"task_key":"pm-seed-038","sector":"Cozinha","phase":"Limpeza, estoque e fechamento","task_text":"Separar e descartar resíduos corretamente.","shift":"Almoço e Janta","sort_order":38},{"task_key":"pm-seed-039","sector":"Cozinha","phase":"Limpeza, estoque e fechamento","task_text":"Identificar, armazenar ou descartar sobras conforme normas de segurança alimentar.","shift":"Almoço e Janta","sort_order":39},{"task_key":"pm-seed-040","sector":"Cozinha","phase":"Limpeza, estoque e fechamento","task_text":"Controlar validade dos produtos abertos.","shift":"Almoço e Janta","sort_order":40},{"task_key":"pm-seed-041","sector":"Cozinha","phase":"Limpeza, estoque e fechamento","task_text":"Organizar geladeiras, freezers e despensa.","shift":"Almoço e Janta","sort_order":41},{"task_key":"pm-seed-042","sector":"Cozinha","phase":"Limpeza, estoque e fechamento","task_text":"Aplicar o sistema PVPS (primeiro que vence, primeiro que sai).","shift":"Almoço e Janta","sort_order":42},{"task_key":"pm-seed-043","sector":"Cozinha","phase":"Limpeza, estoque e fechamento","task_text":"Registrar produtos em falta e perdas.","shift":"Almoço e Janta","sort_order":43},{"task_key":"pm-seed-044","sector":"Cozinha","phase":"Limpeza, estoque e fechamento","task_text":"Conferir estoque básico para o próximo expediente.","shift":"Almoço e Janta","sort_order":44},{"task_key":"pm-seed-045","sector":"Cozinha","phase":"Limpeza, estoque e fechamento","task_text":"Desligar equipamentos que devem ser desligados.","shift":"Almoço e Janta","sort_order":45},{"task_key":"pm-seed-046","sector":"Cozinha","phase":"Limpeza, estoque e fechamento","task_text":"Conferir fechamento de gás, quando aplicável.","shift":"Almoço e Janta","sort_order":46},{"task_key":"pm-seed-047","sector":"Cozinha","phase":"Limpeza, estoque e fechamento","task_text":"Deixar a cozinha limpa e organizada para o próximo turno.","shift":"Almoço e Janta","sort_order":47},{"task_key":"pm-seed-048","sector":"Caixa","phase":"Abertura e organização","task_text":"Abrir o sistema de vendas.","shift":"Almoço e Janta","sort_order":48},{"task_key":"pm-seed-049","sector":"Caixa","phase":"Abertura e organização","task_text":"Conferir funcionamento do computador, celular ou tablet.","shift":"Almoço e Janta","sort_order":49},{"task_key":"pm-seed-050","sector":"Caixa","phase":"Abertura e organização","task_text":"Testar impressora de pedidos e comandas.","shift":"Almoço e Janta","sort_order":50},{"task_key":"pm-seed-051","sector":"Caixa","phase":"Abertura e organização","task_text":"Conferir funcionamento das máquinas de cartão.","shift":"Almoço e Janta","sort_order":51},{"task_key":"pm-seed-052","sector":"Caixa","phase":"Abertura e organização","task_text":"Conferir conexão com a internet.","shift":"Almoço e Janta","sort_order":52},{"task_key":"pm-seed-053","sector":"Caixa","phase":"Abertura e organização","task_text":"Conferir o fundo de troco.","shift":"Almoço e Janta","sort_order":53},{"task_key":"pm-seed-054","sector":"Caixa","phase":"Abertura e organização","task_text":"Organizar dinheiro, comprovantes e materiais do caixa.","shift":"Almoço e Janta","sort_order":54},{"task_key":"pm-seed-055","sector":"Caixa","phase":"Abertura e organização","task_text":"Verificar preços e disponibilidade dos produtos no sistema.","shift":"Almoço e Janta","sort_order":55},{"task_key":"pm-seed-056","sector":"Caixa","phase":"Abertura e organização","task_text":"Conferir funcionamento do cardápio digital.","shift":"Almoço e Janta","sort_order":56},{"task_key":"pm-seed-057","sector":"Caixa","phase":"Abertura e organização","task_text":"Verificar pedidos e mensagens pendentes.","shift":"Almoço e Janta","sort_order":57},{"task_key":"pm-seed-058","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Receber clientes no caixa.","shift":"Almoço e Janta","sort_order":58},{"task_key":"pm-seed-059","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Registrar pedidos presenciais.","shift":"Almoço e Janta","sort_order":59},{"task_key":"pm-seed-060","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Registrar pedidos de hóspedes.","shift":"Almoço e Janta","sort_order":60},{"task_key":"pm-seed-061","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Registrar pedidos por WhatsApp.","shift":"Almoço e Janta","sort_order":61},{"task_key":"pm-seed-062","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Acompanhar pedidos pelo cardápio digital.","shift":"Almoço e Janta","sort_order":62},{"task_key":"pm-seed-063","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Receber e acompanhar pedidos de aplicativos, quando utilizados.","shift":"Almoço e Janta","sort_order":63},{"task_key":"pm-seed-064","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Informar preços, acompanhamentos e adicionais.","shift":"Almoço e Janta","sort_order":64},{"task_key":"pm-seed-065","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Registrar observações e preferências dos clientes.","shift":"Almoço e Janta","sort_order":65},{"task_key":"pm-seed-066","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Encaminhar pedidos à cozinha.","shift":"Almoço e Janta","sort_order":66},{"task_key":"pm-seed-067","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Informar tempo estimado de preparo.","shift":"Almoço e Janta","sort_order":67},{"task_key":"pm-seed-068","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Acompanhar andamento dos pedidos.","shift":"Almoço e Janta","sort_order":68},{"task_key":"pm-seed-069","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Confirmar número da mesa ou quarto.","shift":"Almoço e Janta","sort_order":69},{"task_key":"pm-seed-070","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Confirmar endereço de entrega dos pedidos externos.","shift":"Almoço e Janta","sort_order":70},{"task_key":"pm-seed-071","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Atender telefone e mensagens do restaurante.","shift":"Almoço e Janta","sort_order":71},{"task_key":"pm-seed-072","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Informar produtos indisponíveis.","shift":"Almoço e Janta","sort_order":72},{"task_key":"pm-seed-073","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Oferecer bebidas, sobremesas e adicionais.","shift":"Almoço e Janta","sort_order":73},{"task_key":"pm-seed-074","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Resolver dúvidas simples dos clientes.","shift":"Almoço e Janta","sort_order":74},{"task_key":"pm-seed-075","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Encaminhar reclamações à pessoa responsável.","shift":"Almoço e Janta","sort_order":75},{"task_key":"pm-seed-076","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Fazer correções e cancelamentos autorizados.","shift":"Almoço e Janta","sort_order":76},{"task_key":"pm-seed-077","sector":"Caixa","phase":"Atendimento e vendas","task_text":"Controlar comandas abertas.","shift":"Almoço e Janta","sort_order":77},{"task_key":"pm-seed-078","sector":"Caixa","phase":"Pagamentos e fechamento","task_text":"Receber pagamentos em dinheiro.","shift":"Almoço e Janta","sort_order":78},{"task_key":"pm-seed-079","sector":"Caixa","phase":"Pagamentos e fechamento","task_text":"Receber pagamentos por PIX.","shift":"Almoço e Janta","sort_order":79},{"task_key":"pm-seed-080","sector":"Caixa","phase":"Pagamentos e fechamento","task_text":"Receber pagamentos por cartão de débito e crédito.","shift":"Almoço e Janta","sort_order":80},{"task_key":"pm-seed-081","sector":"Caixa","phase":"Pagamentos e fechamento","task_text":"Conferir aprovação das transações.","shift":"Almoço e Janta","sort_order":81},{"task_key":"pm-seed-082","sector":"Caixa","phase":"Pagamentos e fechamento","task_text":"Emitir comprovantes.","shift":"Almoço e Janta","sort_order":82},{"task_key":"pm-seed-083","sector":"Caixa","phase":"Pagamentos e fechamento","task_text":"Emitir documentos fiscais conforme procedimento.","shift":"Almoço e Janta","sort_order":83},{"task_key":"pm-seed-084","sector":"Caixa","phase":"Pagamentos e fechamento","task_text":"Controlar pagamentos pendentes.","shift":"Almoço e Janta","sort_order":84},{"task_key":"pm-seed-085","sector":"Caixa","phase":"Pagamentos e fechamento","task_text":"Conferir contas de mesas.","shift":"Almoço e Janta","sort_order":85},{"task_key":"pm-seed-086","sector":"Caixa","phase":"Pagamentos e fechamento","task_text":"Registrar consumo de hóspedes para cobrança na hospedagem, quando autorizado.","shift":"Almoço e Janta","sort_order":86},{"task_key":"pm-seed-087","sector":"Caixa","phase":"Pagamentos e fechamento","task_text":"Registrar descontos e cortesias autorizados.","shift":"Almoço e Janta","sort_order":87},{"task_key":"pm-seed-088","sector":"Caixa","phase":"Pagamentos e fechamento","task_text":"Controlar retiradas de dinheiro e sangrias.","shift":"Almoço e Janta","sort_order":88},{"task_key":"pm-seed-089","sector":"Caixa","phase":"Pagamentos e fechamento","task_text":"Conferir valores recebidos por modalidade.","shift":"Almoço e Janta","sort_order":89},{"task_key":"pm-seed-090","sector":"Caixa","phase":"Pagamentos e fechamento","task_text":"Realizar fechamento do caixa.","shift":"Almoço e Janta","sort_order":90},{"task_key":"pm-seed-091","sector":"Caixa","phase":"Pagamentos e fechamento","task_text":"Conferir diferenças e registrar ocorrências.","shift":"Almoço e Janta","sort_order":91},{"task_key":"pm-seed-092","sector":"Caixa","phase":"Pagamentos e fechamento","task_text":"Organizar comprovantes e relatórios de vendas.","shift":"Almoço e Janta","sort_order":92},{"task_key":"pm-seed-093","sector":"Caixa","phase":"Pagamentos e fechamento","task_text":"Encaminhar relatório diário ao responsável.","shift":"Almoço e Janta","sort_order":93},{"task_key":"pm-seed-094","sector":"Caixa","phase":"Pagamentos e fechamento","task_text":"Deixar equipamentos e caixa organizados.","shift":"Almoço e Janta","sort_order":94},{"task_key":"pm-seed-095","sector":"Salão de Mesas","phase":"Preparação do ambiente","task_text":"Abrir e organizar o salão.","shift":"Almoço e Janta","sort_order":95},{"task_key":"pm-seed-096","sector":"Salão de Mesas","phase":"Preparação do ambiente","task_text":"Limpar mesas e cadeiras.","shift":"Almoço e Janta","sort_order":96},{"task_key":"pm-seed-097","sector":"Salão de Mesas","phase":"Preparação do ambiente","task_text":"Higienizar superfícies de contato.","shift":"Almoço e Janta","sort_order":97},{"task_key":"pm-seed-098","sector":"Salão de Mesas","phase":"Preparação do ambiente","task_text":"Varrer e limpar o piso.","shift":"Almoço e Janta","sort_order":98},{"task_key":"pm-seed-099","sector":"Salão de Mesas","phase":"Preparação do ambiente","task_text":"Organizar a disposição das mesas e cadeiras.","shift":"Almoço e Janta","sort_order":99},{"task_key":"pm-seed-100","sector":"Salão de Mesas","phase":"Preparação do ambiente","task_text":"Conferir iluminação e ventilação.","shift":"Almoço e Janta","sort_order":100},{"task_key":"pm-seed-101","sector":"Salão de Mesas","phase":"Preparação do ambiente","task_text":"Ligar ventiladores ou ar-condicionado.","shift":"Almoço e Janta","sort_order":101},{"task_key":"pm-seed-102","sector":"Salão de Mesas","phase":"Preparação do ambiente","task_text":"Organizar porta-guardanapos, saleiros e outros itens.","shift":"Almoço e Janta","sort_order":102},{"task_key":"pm-seed-103","sector":"Salão de Mesas","phase":"Preparação do ambiente","task_text":"Conferir limpeza dos cardápios físicos.","shift":"Almoço e Janta","sort_order":103},{"task_key":"pm-seed-104","sector":"Salão de Mesas","phase":"Preparação do ambiente","task_text":"Conferir QR Codes dos cardápios digitais.","shift":"Almoço e Janta","sort_order":104},{"task_key":"pm-seed-105","sector":"Salão de Mesas","phase":"Preparação do ambiente","task_text":"Organizar pratos, copos e talheres.","shift":"Almoço e Janta","sort_order":105},{"task_key":"pm-seed-106","sector":"Salão de Mesas","phase":"Preparação do ambiente","task_text":"Abastecer guardanapos e materiais de atendimento.","shift":"Almoço e Janta","sort_order":106},{"task_key":"pm-seed-107","sector":"Salão de Mesas","phase":"Preparação do ambiente","task_text":"Conferir disponibilidade de bebidas.","shift":"Almoço e Janta","sort_order":107},{"task_key":"pm-seed-108","sector":"Salão de Mesas","phase":"Preparação do ambiente","task_text":"Verificar apresentação geral do salão.","shift":"Almoço e Janta","sort_order":108},{"task_key":"pm-seed-109","sector":"Salão de Mesas","phase":"Preparação do ambiente","task_text":"Conferir limpeza e abastecimento dos banheiros destinados aos clientes, quando atribuídos ao setor.","shift":"Almoço e Janta","sort_order":109},{"task_key":"pm-seed-110","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Recepcionar clientes e hóspedes.","shift":"Almoço e Janta","sort_order":110},{"task_key":"pm-seed-111","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Acomodar clientes nas mesas.","shift":"Almoço e Janta","sort_order":111},{"task_key":"pm-seed-112","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Apresentar o cardápio.","shift":"Almoço e Janta","sort_order":112},{"task_key":"pm-seed-113","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Explicar pratos, acompanhamentos e adicionais.","shift":"Almoço e Janta","sort_order":113},{"task_key":"pm-seed-114","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Informar promoções e sugestões.","shift":"Almoço e Janta","sort_order":114},{"task_key":"pm-seed-115","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Anotar pedidos e preferências.","shift":"Almoço e Janta","sort_order":115},{"task_key":"pm-seed-116","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Registrar pedidos na comanda.","shift":"Almoço e Janta","sort_order":116},{"task_key":"pm-seed-117","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Encaminhar pedidos ao caixa ou cozinha.","shift":"Almoço e Janta","sort_order":117},{"task_key":"pm-seed-118","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Servir água, refrigerantes, sucos e outras bebidas.","shift":"Almoço e Janta","sort_order":118},{"task_key":"pm-seed-119","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Transportar e servir pratos.","shift":"Almoço e Janta","sort_order":119},{"task_key":"pm-seed-120","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Conferir se os pedidos foram entregues corretamente.","shift":"Almoço e Janta","sort_order":120},{"task_key":"pm-seed-121","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Acompanhar necessidade de adicionais.","shift":"Almoço e Janta","sort_order":121},{"task_key":"pm-seed-122","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Repor bebidas e outros itens solicitados.","shift":"Almoço e Janta","sort_order":122},{"task_key":"pm-seed-123","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Retirar pratos e copos utilizados.","shift":"Almoço e Janta","sort_order":123},{"task_key":"pm-seed-124","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Verificar a satisfação dos clientes.","shift":"Almoço e Janta","sort_order":124},{"task_key":"pm-seed-125","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Atender solicitações durante a refeição.","shift":"Almoço e Janta","sort_order":125},{"task_key":"pm-seed-126","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Encaminhar reclamações para solução.","shift":"Almoço e Janta","sort_order":126},{"task_key":"pm-seed-127","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Entregar contas ou orientar pagamentos.","shift":"Almoço e Janta","sort_order":127},{"task_key":"pm-seed-128","sector":"Salão de Mesas","phase":"Atendimento aos clientes","task_text":"Agradecer e se despedir dos clientes.","shift":"Almoço e Janta","sort_order":128},{"task_key":"pm-seed-129","sector":"Salão de Mesas","phase":"Organização e fechamento","task_text":"Recolher louças, copos e talheres.","shift":"Almoço e Janta","sort_order":129},{"task_key":"pm-seed-130","sector":"Salão de Mesas","phase":"Organização e fechamento","task_text":"Encaminhar utensílios sujos para lavagem.","shift":"Almoço e Janta","sort_order":130},{"task_key":"pm-seed-131","sector":"Salão de Mesas","phase":"Organização e fechamento","task_text":"Higienizar mesas após cada atendimento.","shift":"Almoço e Janta","sort_order":131},{"task_key":"pm-seed-132","sector":"Salão de Mesas","phase":"Organização e fechamento","task_text":"Reorganizar cadeiras.","shift":"Almoço e Janta","sort_order":132},{"task_key":"pm-seed-133","sector":"Salão de Mesas","phase":"Organização e fechamento","task_text":"Preparar mesas para novos clientes.","shift":"Almoço e Janta","sort_order":133},{"task_key":"pm-seed-134","sector":"Salão de Mesas","phase":"Organização e fechamento","task_text":"Repor guardanapos e materiais de consumo.","shift":"Almoço e Janta","sort_order":134},{"task_key":"pm-seed-135","sector":"Salão de Mesas","phase":"Organização e fechamento","task_text":"Recolher resíduos do salão.","shift":"Almoço e Janta","sort_order":135},{"task_key":"pm-seed-136","sector":"Salão de Mesas","phase":"Organização e fechamento","task_text":"Limpar balcões e aparadores.","shift":"Almoço e Janta","sort_order":136},{"task_key":"pm-seed-137","sector":"Salão de Mesas","phase":"Organização e fechamento","task_text":"Conferir objetos esquecidos pelos clientes.","shift":"Almoço e Janta","sort_order":137},{"task_key":"pm-seed-138","sector":"Salão de Mesas","phase":"Organização e fechamento","task_text":"Recolher e organizar materiais de atendimento.","shift":"Almoço e Janta","sort_order":138},{"task_key":"pm-seed-139","sector":"Salão de Mesas","phase":"Organização e fechamento","task_text":"Realizar limpeza final de mesas, cadeiras e pisos.","shift":"Almoço e Janta","sort_order":139},{"task_key":"pm-seed-140","sector":"Salão de Mesas","phase":"Organização e fechamento","task_text":"Desligar iluminação e climatização conforme orientação.","shift":"Almoço e Janta","sort_order":140},{"task_key":"pm-seed-141","sector":"Salão de Mesas","phase":"Organização e fechamento","task_text":"Conferir portas e janelas.","shift":"Almoço e Janta","sort_order":141},{"task_key":"pm-seed-142","sector":"Salão de Mesas","phase":"Organização e fechamento","task_text":"Deixar o salão preparado para o próximo expediente.","shift":"Almoço e Janta","sort_order":142},{"task_key":"pm-seed-143","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Receber mercadorias de fornecedores.","shift":"Almoço e Janta","sort_order":143},{"task_key":"pm-seed-144","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Conferir quantidades e condições dos produtos recebidos.","shift":"Almoço e Janta","sort_order":144},{"task_key":"pm-seed-145","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Organizar o estoque de alimentos e bebidas.","shift":"Almoço e Janta","sort_order":145},{"task_key":"pm-seed-146","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Identificar produtos próximos do vencimento.","shift":"Almoço e Janta","sort_order":146},{"task_key":"pm-seed-147","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Elaborar lista de compras ou reposições.","shift":"Almoço e Janta","sort_order":147},{"task_key":"pm-seed-148","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Informar equipamentos danificados.","shift":"Almoço e Janta","sort_order":148},{"task_key":"pm-seed-149","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Registrar problemas de manutenção.","shift":"Almoço e Janta","sort_order":149},{"task_key":"pm-seed-150","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Ajudar a organizar pedidos para retirada.","shift":"Almoço e Janta","sort_order":150},{"task_key":"pm-seed-151","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Conferir pedidos de delivery antes da entrega.","shift":"Almoço e Janta","sort_order":151},{"task_key":"pm-seed-152","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Entregar pedidos no ponto de retirada.","shift":"Almoço e Janta","sort_order":152},{"task_key":"pm-seed-153","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Atender hóspedes nos quartos, quando o serviço estiver disponível.","shift":"Almoço e Janta","sort_order":153},{"task_key":"pm-seed-154","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Recolher bandejas e utensílios dos quartos conforme procedimento.","shift":"Almoço e Janta","sort_order":154},{"task_key":"pm-seed-155","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Auxiliar outro setor nos horários de maior movimento.","shift":"Almoço e Janta","sort_order":155},{"task_key":"pm-seed-156","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Participar de inventários e contagens de estoque.","shift":"Almoço e Janta","sort_order":156},{"task_key":"pm-seed-157","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Informar reclamações, perdas e ocorrências.","shift":"Almoço e Janta","sort_order":157},{"task_key":"pm-seed-158","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Seguir padrões de apresentação pessoal, higiene e atendimento.","shift":"Almoço e Janta","sort_order":158},{"task_key":"pm-seed-159","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Zelar pela conservação de equipamentos e instalações.","shift":"Almoço e Janta","sort_order":159},{"task_key":"pm-seed-160","sector":"Atividades Gerais","phase":"Atividades compartilhadas","task_text":"Registrar tarefas concluídas e pendências para o próximo turno.","shift":"Almoço e Janta","sort_order":160}];
    for(let i=0;i<rows.length;i+=10){
      const part=rows.slice(i,i+10);
      const stm=part.map(x=>db.prepare(
        "INSERT OR IGNORE INTO staff_people_tasks(task_key,sector,phase,task_text,shift,responsibles_json,active,is_seed,sort_order) VALUES(?,?,?,?,?,'[]',1,1,?)"
      ).bind(x.task_key,x.sector,x.phase,x.task_text,x.shift,x.sort_order));
      await db.batch(stm);
    }
    await db.prepare(
      "INSERT OR REPLACE INTO app_settings(setting_key,value_json,updated_at_utc) VALUES(?,?,CURRENT_TIMESTAMP)"
    ).bind(marker,"1").run();
}

function parse(x){try{return JSON.parse(x||"[]")}catch{return[]}}
function customerPhoneKey(value){
  const digits=String(value||'').replace(/\D/g,'');
  return digits.replace(/^55(?=\d{10,11}$)/,'');
}
function customerPhoneDisplay(value){return t(String(value||'').trim(),80)}
function pct(x){x=Number(x||0);return Number.isFinite(x)?x:0}
function actionDateUtc(value,label="data"){
  const day=String(value||"").trim();
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day))throw paymentError(`Informe ${label} no formato correto.`);
  const date=new Date(day+"T15:00:00.000Z");
  if(!Number.isFinite(date.valueOf())||date.toISOString().slice(0,10)!==day)throw paymentError(`Informe uma ${label} válida.`);
  if(day>B().day)throw paymentError(`A ${label} não pode ser futura.`);
  return date.toISOString();
}
async function costMap(db){let r=await db.prepare("SELECT item_name,cost_cents FROM product_costs").all(),m={};for(const x of(r.results||[]))m[x.item_name]=Number(x.cost_cents||0);return m}
async function snapshotCosts(e,k,items){try{let m=await costMap(e.ORDER_DB),st=[];for(const i of(items||[])){let n=t(i.name||"Item",120),q=Math.max(1,Number(i.quantity||1)),uc=f124SkewerUnitCost(i)||Number(m[n]||0);st.push(e.ORDER_DB.prepare("INSERT INTO order_cost_snapshot(order_key,item_name,quantity,unit_cost_cents,total_cost_cents) VALUES(?,?,?,?,?)").bind(k,n,q,uc,Math.round(uc*q)))}if(st.length)await e.ORDER_DB.batch(st)}catch{}}
function marketKey(){return "MK-"+Date.now().toString(36).toUpperCase()+"-"+Math.random().toString(36).slice(2,7).toUpperCase()}
async function marketPurchaseWithItems(db,r){
  if(!r)return null;
  let it=await db.prepare("SELECT * FROM market_purchase_items WHERE purchase_key=? ORDER BY id").bind(r.purchase_key).all();
  return {...r,items:it.results||[]}
}
function safeNum(v,d=0){let n=Number(v);return Number.isFinite(n)?n:d}
function orderItemName(item,index=0){const source=item&&typeof item==='object'?item:{},name=t(source.name||source.title||source.item_name||source.product_name||source.label||'',120).trim();return name||`Item do pedido ${index+1}`}
function safeOrderImage(value){const image=String(Array.isArray(value)?value[0]:(value||'')).trim();if(!image||/^data:/i.test(image)||image.length>300)return'';return image.slice(0,300)}
function normalizeOrderItem(item,index=0){const source=Array.isArray(item)?{name:item[0],unit_amount:item[1],description:item[2],image:item[3],kitchen_item:item[4],category:item[5]}:(item&&typeof item==='object'?item:{});return{...source,name:orderItemName(source,index),image:safeOrderImage(source.image||source.img||source.image_url)}}
function normalizeOrderItems(value){const list=Array.isArray(value)?value:(Array.isArray(value?.items)?value.items:(Array.isArray(value?.lines)?value.lines:[]));return list.map((item,index)=>normalizeOrderItem(item,index))}
function row(x){const {scheduled_request_id,scheduled_request_hash,...visible}=x;return{...visible,room_production_release_required:roomNeedsRelease(x),delivery_items:deliveryItemsFromJson(x.delivery_items_json),items:normalizeOrderItems(parse(x.items_json)),destination_meta:parse(x.destination_meta_json||"{}"),weather:parse(x.weather_json||"{}"),fiscal:parse(x.fiscal_json||"{}"),payment_allocations:parse(x.payment_allocations_json||"[]"),payment_paid_cents:Number(x.payment_paid_cents||0)}}
const PAYMENT_GROUP_ID=/^[a-z0-9_-]{16,80}$/i;

async function ensurePaymentGroupSchema(db){
    await db.prepare(`CREATE TABLE IF NOT EXISTS cash_payment_groups (
      group_id TEXT NOT NULL PRIMARY KEY,
      request_json TEXT NOT NULL,
      group_json TEXT NOT NULL
    )`).run();
}

const F123_CASH_CATALOG = [{"id":"Sopa de Carne","name":"Sopa de Carne","category":"Sopas","price_cents":2300,"image":"img_036_sopa.png","description":"Sopa de carne da casa.","kind":"","options":[],"kitchen_item":true},{"id":"Filezinhos de Frango","name":"Filezinhos de Frango","category":"Pratos Executivos","price_cents":2599,"image":"img_002_f47e984ca15c19a0.png","description":"Filezinhos de frango. Escolha de 1 a 3 acompanhamentos.","kind":"exec","options":["Arroz","Salada de tomate","Salada de alface com tomate","Feijão tropeiro","Feijão de caldo","Batata frita"],"kitchen_item":true},{"id":"Alcatra Acebolada","name":"Alcatra Acebolada","category":"Pratos Executivos","price_cents":3299,"image":"img_003_468860526f7fe191.png","description":"Alcatra acebolada. Escolha de 1 a 3 acompanhamentos.","kind":"exec","options":["Arroz","Salada de tomate","Salada de alface com tomate","Feijão tropeiro","Feijão de caldo","Batata frita"],"kitchen_item":true},{"id":"Frango ou Carne à Parmegiana","name":"Frango ou Carne à Parmegiana","category":"Pratos Executivos","price_cents":3999,"image":"img_005_eb8016876c7a372b.jpg","description":"Parmegiana. Escolha de 1 a 3 acompanhamentos.","kind":"exec","options":["Arroz","Salada de tomate","Salada de alface com tomate","Feijão tropeiro","Feijão de caldo","Batata frita"],"kitchen_item":true},{"id":"Carneiro","name":"Carneiro","category":"Pratos Executivos","price_cents":3699,"image":"img_006_c2e5fe94ba78371a.png","description":"Carneiro, arroz, pirão e salada.","kind":"","options":[],"kitchen_item":true},{"id":"Salada Tropical da Casa","name":"Salada Tropical da Casa","category":"Salada Tropical","price_cents":2999,"image":"img_008_f13e3bb17009473f.jpg","description":"Mix de folhas, cenoura, brócolis, macarrão parafuso, manga, ricota, ovo de codorna, tomate e milho. Molho de mostarda.","kind":"salada","options":[],"kitchen_item":true},{"id":"Cuscuz com ovo e queijo","name":"Cuscuz com ovo e queijo","category":"Cuscuz","price_cents":1800,"image":"","description":"Cuscuz com ovo e queijo.","kind":"","options":[],"kitchen_item":true},{"id":"Chapada Diamantina","name":"Chapada Diamantina","category":"Cuscuz","price_cents":1799,"image":"img_010_97194ef9a62ac6e0.png","description":"Cuscuz recheado com carne ou frango desfiado e queijo muçarela.","kind":"chapada","options":[],"kitchen_item":true},{"id":"Completão","name":"Completão","category":"Cuscuz","price_cents":2599,"image":"img_009_439dd6d421305c42.jpg","description":"Cuscuz com queijo, carne ou frango e ovo.","kind":"completao","options":[],"kitchen_item":true},{"id":"Cuscuz com Carneiro","name":"Cuscuz com Carneiro","category":"Cuscuz","price_cents":2899,"image":"img_011_ba12fa61e3bb1a3a.jpg","description":"Cuscuz com carneiro cozido.","kind":"","options":[],"kitchen_item":true},{"id":"Omelete de Frango","name":"Omelete de Frango","category":"Omeletes","price_cents":1799,"image":"img_012_ea306bac8db3b52b.png","description":"Frango desfiado, queijo, tomate e cebola.","kind":"","options":[],"kitchen_item":true},{"id":"Omelete de Carne do Sol","name":"Omelete de Carne do Sol","category":"Omeletes","price_cents":1999,"image":"img_013_44b0f11db4e529ad.png","description":"Carne do sol desfiada, queijo, tomate e cebola.","kind":"","options":[],"kitchen_item":true},{"id":"Tapioca de Frango","name":"Tapioca de Frango","category":"Tapiocas","price_cents":1799,"image":"img_014_d79458570e6609d4.png","description":"Frango desfiado e queijo.","kind":"","options":[],"kitchen_item":true},{"id":"Tapioca de Carne do Sol","name":"Tapioca de Carne do Sol","category":"Tapiocas","price_cents":1999,"image":"img_015_ed86faae49eef083.png","description":"Carne do sol desfiada e queijo.","kind":"","options":[],"kitchen_item":true},{"id":"X-Salada","name":"X-Salada","category":"Hambúrgueres","price_cents":1699,"image":"img_016_e5577318454860a7.jpg","description":"Hambúrguer, queijo muçarela, alface e tomate.","kind":"burger","options":[],"kitchen_item":true},{"id":"X-Frango","name":"X-Frango","category":"Hambúrgueres","price_cents":2000,"image":"img_017_c65dd6bcbfdb433a.jpg","description":"120 g de frango, queijo, alface e tomate.","kind":"burger","options":[],"kitchen_item":true},{"id":"X-Alcatra","name":"X-Alcatra","category":"Hambúrgueres","price_cents":2800,"image":"img_018_583457c772eb723a.jpg","description":"120 g de alcatra, queijo, alface e tomate.","kind":"burger","options":[],"kitchen_item":true},{"id":"X-Tudo","name":"X-Tudo","category":"Hambúrgueres","price_cents":2499,"image":"img_019_363539e7a6852e53.jpg","description":"Hambúrguer, frango, ovo, queijo muçarela, tomate e alface.","kind":"burger","options":[],"kitchen_item":true},{"id":"Heineken lata","name":"Heineken lata","category":"Bebidas","price_cents":1300,"image":"img_035_heineken_lata.png","description":"Heineken lata gelada.","kind":"","options":[],"kitchen_item":false},{"id":"Água com gás 500 ml","name":"Água com gás 500 ml","category":"Bebidas","price_cents":500,"image":"img_020_475368b15aeb3a4c.jpg","description":"Garrafa 500 ml — com gás.","kind":"","options":[],"kitchen_item":false},{"id":"Água sem gás 500 ml","name":"Água sem gás 500 ml","category":"Bebidas","price_cents":400,"image":"img_021_52ac406cdf00dcca.jpg","description":"Garrafa 500 ml — sem gás.","kind":"","options":[],"kitchen_item":false},{"id":"Água 1,5 L","name":"Água 1,5 L","category":"Bebidas","price_cents":800,"image":"img_022_838a0d7e09e8dd08.jpg","description":"Garrafa 1,5 litro — sem gás.","kind":"","options":[],"kitchen_item":false},{"id":"Refrigerante 350 ml","name":"Refrigerante 350 ml","category":"Bebidas","price_cents":699,"image":"img_023_bd055632942ebb14.jpg","description":"Escolha a marca e depois Normal ou Zero.","kind":"refri","options":[],"kitchen_item":false},{"id":"Suco","name":"Suco","category":"Bebidas","price_cents":800,"image":"img_033_1f42dde1d1a7235c.jpg","description":"Escolha o sabor disponível.","kind":"suco","options":[],"kitchen_item":false},{"id":"Café 200 ml","name":"Café 200 ml","category":"Cafés","price_cents":499,"image":"img_025_0349abf2bfe33061.jpg","description":"","kind":"","options":[],"kitchen_item":false},{"id":"Café com leite 200 ml","name":"Café com leite 200 ml","category":"Cafés","price_cents":599,"image":"img_026_9c4ce0bb6e11411e.jpg","description":"","kind":"","options":[],"kitchen_item":false},{"id":"Café descafeinado 200 ml","name":"Café descafeinado 200 ml","category":"Cafés","price_cents":699,"image":"img_027_57047306cc5a2008.jpg","description":"","kind":"","options":[],"kitchen_item":false},{"id":"Ovo","name":"Ovo","category":"Extras","price_cents":299,"image":"img_028_64e57b7f10cba185.jpg","description":"","kind":"ovo","options":[],"kitchen_item":true},{"id":"Batata frita","name":"Batata frita","category":"Extras","price_cents":799,"image":"img_029_838cd46b2672aef9.jpg","description":"","kind":"","options":[],"kitchen_item":true},{"id":"Salada de alface com tomate","name":"Salada de alface com tomate","category":"Extras","price_cents":299,"image":"img_050_salada_alface_tomate.png","description":"Alface fresca com tomate.","kind":"","options":[],"kitchen_item":true},{"id":"Arroz","name":"Arroz","category":"Extras","price_cents":499,"image":"img_031_0f8465a05342bef3.jpg","description":"","kind":"","options":[],"kitchen_item":true},{"id":"Feijão","name":"Feijão","category":"Extras","price_cents":499,"image":"img_032_84351f3d6b12e886.jpg","description":"","kind":"","options":[],"kitchen_item":true},{"id":"Sumo de limão","name":"Sumo de limão","category":"Extras","price_cents":150,"image":"img_033_1f42dde1d1a7235c.jpg","description":"","kind":"","options":[],"kitchen_item":false}];

F123_CASH_CATALOG.splice(F123_CASH_CATALOG.findIndex(item=>item.name==='X-Salada'),0,{id:'Pão com ovo',name:'Pão com ovo',category:'Lanches',price_cents:0,image:'',description:'Pão com ovo. Foto a inserir pelo painel.',kind:'',options:[],kitchen_item:true});
if(!F123_CASH_CATALOG.some(item=>item.name==='Pão com queijo e ovo'))F123_CASH_CATALOG.splice(F123_CASH_CATALOG.findIndex(item=>item.name==='X-Salada'),0,{id:'Pão com queijo e ovo',name:'Pão com queijo e ovo',category:'Lanches',price_cents:0,image:'',description:'Pão com queijo e ovo. Foto a inserir pelo painel.',kind:'',options:[],kitchen_item:true});
for(const item of F123_CASH_CATALOG){if(item.category==='Hambúrgueres')item.category='Lanches';if(item.name==='Batata frita')item.price_cents=1199;}

const f123ManualMethods = new Set(['pix','dinheiro','debito','credito','cartao','especie','transferencia','outro','cartao debito','cartao credito','cartao de debito','cartao de credito']);
const f123PortionKeys = new Map([
  ['Feijão tropeiro','feijao_tropeiro_cents'],
  ['Feijão de caldo','feijao_caldo_cents'],
]);

for(const item of F123_CASH_CATALOG){
  const priceUpdates={'Chapada Diamantina':2299,'Omelete de Frango':2399,'Omelete de Carne do Sol':2999,'Tapioca de Frango':2199,'Tapioca de Carne do Sol':2899};
  if(Number.isInteger(priceUpdates[item.name])) item.price_cents=priceUpdates[item.name];
  item.options=(item.options||[]).filter(name=>name!=='Salada de tomate').map(name=>name==='Salada de alface com tomate'?'Salada Tomate e Alface':name);
  if(item.name==='Salada de alface com tomate'){
    item.id='Salada Tomate e Alface';
    item.name='Salada Tomate e Alface';
    item.description='Tomate e alface frescos.';
  }
}

function f123CashMethodKey(value) {
  return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase().replace(/\s+/g,' ');
}

function f123CashSettled(order) {
  return ['pago','gratuito'].includes(f123CashMethodKey(order.payment_status));
}

function f123CashSaleValue(order) {
  return c(f123CashMethodKey(order.payment_status)==='gratuito' ? order.payment_paid_cents : order.total_cents);
}

function f123CashActor(body) {
  const name=t(body?.responsible_name||'',120).trim();
  const reason=t(body?.reason||'',1000).trim();
  if(name.length<2||reason.length<3)throw paymentError('Informe o nome e o motivo da alteração.');
  return {name,reason};
}

async function f123CashEditSchema(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS cash_order_changes (
    request_id TEXT NOT NULL PRIMARY KEY, order_key TEXT NOT NULL, action TEXT NOT NULL,
    responsible_name TEXT NOT NULL, reason TEXT NOT NULL, before_json TEXT NOT NULL,
    after_json TEXT NOT NULL, request_json TEXT NOT NULL,
    created_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`).run();
}

function f123CashAuditInsert(db, requestId, key, action, actor, before, after, request, guard, bindings) {
  // A stale snapshot makes the guarded primary key null, rolling back the D1 batch.
  return db.prepare(`INSERT INTO cash_order_changes
    (request_id,order_key,action,responsible_name,reason,before_json,after_json,request_json)
    VALUES (CASE WHEN ${guard} THEN ? ELSE NULL END,?,?,?,?,?,?,?)`)
    .bind(...bindings,requestId,key,action,actor.name,actor.reason,JSON.stringify(before),JSON.stringify(after),JSON.stringify(request));
}

function f123CashOpenPixCondition(column) {
  return `NOT EXISTS (SELECT 1 FROM seabra_pix_charges WHERE order_key=${column} AND status IN ('creating','waiting','review'))`;
}

function f123CashComplimentaryWrite(db, values) {
  const {order,history,paid,amount,cost,now}=values;
  return db.prepare(`UPDATE orders SET payment_allocations_json=?,payment_paid_cents=?,payment_status='gratuito',
    complimentary_value_cents=?,complimentary_cost_cents=?,complimentary_at_utc=?,updated_at_utc=CURRENT_TIMESTAMP WHERE order_key=?`)
    .bind(history,paid,amount,cost,now,order.order_key);
}

async function f123CashComplimentary(db, body, fields) {
  const {id,orders,expected,requestJson}=fields;
  if(orders.some(selection=>!selection.full)||body.fiscal_requested===true) {
    throw paymentError('Gratuito vale para o saldo completo e não registra recebimento ou nota de pagamento.');
  }
  await ensurePaymentGroupSchema(db);
  const keys=orders.map(order=>order.order_key);
  const replay=async saved=>{
    if(saved.request_json!==requestJson)throw paymentError('Este identificador já foi usado em outro pagamento.',409);
    return {group:parse(saved.group_json),orders:(await selectPaymentOrders(db,keys)).map(row)};
  };
  const saved=await savedPaymentGroup(db,id);
  if(saved)return replay(saved);
  await seabraPixDb(db);
  const rows=await selectPaymentOrders(db,keys);
  if(rows.length!==keys.length)throw paymentError('Um dos pedidos não foi encontrado.',404);
  if(rows.length>1){
    const table=tableForPayment(rows[0]),day=rows[0].day;
    if(!table||!day||rows.some(order=>tableForPayment(order)!==table||order.day!==day)) {
      throw paymentError('Selecione somente pedidos da mesma mesa e do mesmo dia.');
    }
  }
  const now=new Date().toISOString();
  const group={id,created_at_utc:now,payment_method:'Gratuito',complimentary:true,amount_cents:0,
    complimentary_value_cents:0,complimentary_cost_cents:0,fiscal_requested:false,fiscal_data:{},orders:[]};
  const changes=rows.map(order=>{
    if(scheduledPixRequired(order)||order.pagbank_checkout_id) {
      throw paymentError('Conclua a cobrança já emitida antes de encerrar o pedido no Caixa.',409);
    }
    const {allocations,lines,amount,extra,paid}=paymentAllocation(order,{full:true});
    const originalPaid=paid-amount;
    const cost=Math.round(amount*0.4);
    const sequence=allocations.length+1;
    const comp={payment_id:'P'+sequence,sequence,group_id:id,created_at_utc:now,payment_method:'Gratuito',
      complimentary:true,amount_cents:0,complimentary_value_cents:amount,complimentary_cost_cents:cost,
      items:lines,extra_cents:extra,fiscal_requested:false,fiscal_status:'nao_solicitada',fiscal_data:{}};
    const history=JSON.stringify([...allocations,comp]);
    if(history.length>100000)throw paymentError('O histórico de pagamentos atingiu o limite permitido.',409);
    group.complimentary_value_cents+=amount;
    group.complimentary_cost_cents+=cost;
    group.orders.push({order_key:order.order_key,general_number:order.general_number,destination_details:order.destination_details,
      amount_cents:0,complimentary_value_cents:amount,complimentary_cost_cents:cost,extra_cents:extra,items:lines});
    return f123CashComplimentaryWrite(db,{order,history,paid:originalPaid,amount,cost,now});
  });
  if(group.complimentary_value_cents!==expected)throw paymentError('O saldo mudou. Atualize a fila antes de registrar Gratuito.',409);
  const fieldsToGuard=[...PAYMENT_ORDER_SNAPSHOT_FIELDS,'pagbank_checkout_id','scheduled_pix_required'];
  const snapshot=JSON.stringify(rows.map(order=>Object.fromEntries(['order_key',...fieldsToGuard].map(field=>[field,order[field]??null]))));
  const guard=fieldsToGuard.map(field=>`source.${field} IS json_extract(snapshot.value,'$.${field}')`).join(' AND ');
  const insert=db.prepare(`INSERT INTO cash_payment_groups(group_id,request_json,group_json)
    VALUES (CASE WHEN (SELECT COUNT(*) FROM orders AS source JOIN json_each(?) AS snapshot
      ON source.order_key=json_extract(snapshot.value,'$.order_key')
      WHERE ${guard} AND ${f123CashOpenPixCondition('source.order_key')})=? THEN ? ELSE NULL END,?,?)`)
    .bind(snapshot,rows.length,id,requestJson,JSON.stringify(group));
  try{await db.batch([insert,...changes]);}
  catch(error){
    const existing=await savedPaymentGroup(db,id);
    if(existing)return replay(existing);
    if(String(error?.message||error).includes('NOT NULL constraint failed: cash_payment_groups.group_id')) {
      throw paymentError('O pedido mudou ou tem Pix aberto. Confira o Caixa e atualize a fila.',409);
    }
    throw error;
  }
  return {group,orders:(await selectPaymentOrders(db,keys)).map(row)};
}

async function f123CashCatalog(db) {
  const {results}=await db.prepare("SELECT setting_key,value_json FROM app_settings WHERE setting_key IN ('menu_availability','menu_extra_portions','lanche_prices','drink_settings')").all();
  const settings=Object.fromEntries((results||[]).map(setting=>[setting.setting_key,parse(setting.value_json)]));
  const available={...(settings.menu_availability||{})};
  if(!Object.hasOwn(available,'Salada Tomate e Alface') && Object.hasOwn(available,'Salada de alface com tomate')) available['Salada Tomate e Alface']=available['Salada de alface com tomate'];
  available['Salada de tomate']=false;
  const portions=settings.menu_extra_portions||{};
  const lanchePrices=settings.lanche_prices||{};
  const lanchePriceKeys={'Pão com ovo':'pao_com_ovo_cents','Pão com queijo e ovo':'pao_com_queijo_e_ovo_cents'};
  const drinks=settings.drink_settings||{};
  const sizes=['normal','zero'];
  const brands=Array.isArray(drinks.refri_brands)&&drinks.refri_brands.length?drinks.refri_brands:['Coca-Cola'];
  const juice=Array.isArray(drinks.juice_flavors)?drinks.juice_flavors:[];
  const entries=F123_CASH_CATALOG.filter(item=>available[item.name]!==false).map(item=>({...item,
    price_cents:Number.isSafeInteger(lanchePrices[lanchePriceKeys[item.name]])&&lanchePrices[lanchePriceKeys[item.name]]>0?lanchePrices[lanchePriceKeys[item.name]]:item.price_cents,
    options:(item.options||[]).filter(name=>available[name]!==false),
  }));
  for(const item of entries){
    if(item.kind==='refri')item.variants=Object.fromEntries(brands.map(brand=>{
      const allowed=sizes.filter(type=>drinks.refri_variants?.[brand]?.includes(type));
      return [brand,allowed.length?allowed:sizes];
    }));
    if(item.kind==='suco'){item.flavors=juice;item.milk_fee_cents=Number.isSafeInteger(drinks.juice_milk_fee_cents)&&drinks.juice_milk_fee_cents>0?drinks.juice_milk_fee_cents:0;}
  }
  for(const [name,key] of f123PortionKeys){
    if(available[name]!==false&&Number.isSafeInteger(portions[key])&&portions[key]>0&&!entries.some(item=>item.name===name)) {
      entries.push({id:name,name,category:'Extras',price_cents:portions[key],kind:'',kitchen_item:true,options:[]});
    }
  }
  return entries.concat(f124SkewerProducts((await f124ReadSkewerSettings(db)).settings));
}

// Catálogo usado pelo lançamento retroativo. Ele inclui o cardápio completo e
// os itens cadastrados no Caixa (por exemplo, Pé de moleque), mas nunca aceita
// preço enviado pelo navegador: o preço sempre vem da configuração atual.
async function f124RetroactiveCatalog(db) {
  const items = await f123CashCatalog(db);
  const existing = new Set(items.map(item => String(item.id)));
  const cash = await db.prepare("SELECT item_key,name,category,price_cents,active,public_active FROM cash_items WHERE active=1 ORDER BY category,name").all();
  for (const item of (cash.results || [])) {
    const id = 'cash:' + String(item.item_key || item.name);
    if (existing.has(id) || items.some(entry => entry.name === item.name)) continue;
    items.push({id,name:item.name,category:'Caixa — '+(item.category || 'Outros'),price_cents:Math.max(0,Number(item.price_cents || 0)),image:'',description:'Item cadastrado no Caixa.',kind:'',options:[],kitchen_item:false,source:'cash'});
  }
  return items;
}

function f124RetroactiveLocalUtc(day, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || '')) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(time || ''))) {
    throw paymentError('Informe a data e o horário retroativo no formato correto.', 400);
  }
  const [year, month, date] = String(day).split('-').map(Number);
  const [hour, minute] = String(time).split(':').map(Number);
  const localDay = new Date(Date.UTC(year, month - 1, date, 0, 0, 0));
  const candidate = new Date(Date.UTC(year, month - 1, date, hour + 3, minute, 0));
  if (!Number.isFinite(localDay.valueOf()) || localDay.toISOString().slice(0, 10) !== String(day) || !Number.isFinite(candidate.valueOf())) {
    throw paymentError('Informe uma data retroativa válida.', 400);
  }
  if (String(day) > B().day) throw paymentError('A data do lançamento não pode ser futura.', 400);
  return candidate.toISOString().slice(0, 19).replace('T', ' ');
}

async function f124RetroactiveCompanies(db) {
  const companies = await db.prepare("SELECT * FROM billing_companies WHERE active=1 ORDER BY name").all();
  const employees = await db.prepare("SELECT * FROM billing_employees WHERE active=1 ORDER BY name").all();
  const byCompany = new Map();
  for (const employee of (employees.results || [])) {
    const list = byCompany.get(employee.company_key) || [];
    list.push({employee_key:employee.employee_key,name:employee.name,code:employee.code});
    byCompany.set(employee.company_key, list);
  }
  return (companies.results || []).map(company => ({
    company_key:company.company_key,name:company.name,cnpj:company.cnpj,code:company.code,
    employees:byCompany.get(company.company_key) || []
  }));
}

async function f124RetroactiveCreate(env, body) {
  await ensureOrdersSchema(env);
  await ensureCashSchema(env);
  await ensureBillingSchema(env);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw paymentError('Dados do lançamento retroativo inválidos.', 400);
  const day = t(body.day || '', 10).trim();
  const time = t(body.time || '', 5).trim();
  const createdAtUtc = f124RetroactiveLocalUtc(day, time);
  const type = t(body.destination_type || 'Mesa', 20).trim();
  const destination = O[type];
  if (!destination) throw paymentError('Escolha uma origem válida para o pedido.', 400);
  const destinationNumber = Math.max(0, Math.floor(Number(body.destination_number || 0)));
  const destinationDetails = t(body.destination_details || (destinationNumber ? `${destination[2]} ${destinationNumber}` : destination[2]), 800).trim();
  const customerName = t(body.customer_name || 'Lançamento retroativo', 120).trim() || 'Lançamento retroativo';
  const responsibleName = t(body.responsible_name || '', 120).trim();
  if (responsibleName.length < 2) throw paymentError('Informe o responsável pelo lançamento.', 400);
  const reason = t(body.reason || 'Lançamento retroativo', 500).trim();
  if (reason.length < 3) throw paymentError('Informe o motivo do lançamento.', 400);
  const method = t(body.payment_method || 'Crédito', 80).trim() || 'Crédito';
  const itemsInput = Array.isArray(body.items) ? body.items : [];
  if (!itemsInput.length || itemsInput.length > 40) throw paymentError('Adicione de 1 a 40 itens ao pedido.', 400);
  const catalog = await f124RetroactiveCatalog(env.ORDER_DB);
  const items = f123CashMenuItems(catalog, {edit_count:0}, itemsInput);
  if (!items.length) throw paymentError('Adicione pelo menos um item ao pedido.', 400);
  const subtotal = items.reduce((sum, item) => sum + Math.max(0, Number(item.unit_amount || 0)) * Math.max(1, Number(item.quantity || 1)), 0);
  if (!Number.isSafeInteger(subtotal) || subtotal < 0) throw paymentError('O total do pedido é inválido.', 400);
  const billing = f123CashMethodKey(method) === 'faturamento';
  let company = null, employee = null;
  if (billing) {
    const companyKey = t(body.billing_company_key || '', 120).trim();
    const employeeKey = t(body.billing_employee_key || '', 120).trim();
    company = await env.ORDER_DB.prepare("SELECT * FROM billing_companies WHERE company_key=? AND active=1").bind(companyKey).first();
    employee = await env.ORDER_DB.prepare("SELECT * FROM billing_employees WHERE employee_key=? AND company_key=? AND active=1").bind(employeeKey, companyKey).first();
    if (!company || !employee) throw paymentError('Selecione a empresa e o empregado do faturamento.', 400);
  }
  const counterDay = day;
  await env.ORDER_DB.prepare("INSERT OR IGNORE INTO order_counters(day,global_seq,mesa_seq,quarto_seq,retirada_seq,entrega_seq,balcao_seq) VALUES(?,0,0,0,0,0,0)").bind(counterDay).run();
  await env.ORDER_DB.prepare("UPDATE order_counters SET global_seq=global_seq+1," + destination[0] + "=" + destination[0] + "+1 WHERE day=?").bind(counterDay).run();
  const sequence = await env.ORDER_DB.prepare("SELECT global_seq," + destination[0] + " AS origin_number FROM order_counters WHERE day=?").bind(counterDay).first();
  const generalNumber = Number(sequence?.global_seq || 0);
  const originNumber = Number(sequence?.origin_number || 0);
  if (!generalNumber) throw paymentError('Não foi possível gerar o número do pedido retroativo.', 500);
  const orderKey = key(counterDay, generalNumber);
  const meta = {type,retroactive:true,retroactive_responsible:responsibleName,retroactive_reason:reason};
  if (destinationNumber) meta.table_number = destinationNumber;
  const trackingToken = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
  const billingStatus = billing ? 'aberto' : 'nao_faturado';
  const write = await env.ORDER_DB.prepare(`INSERT INTO orders(
    order_key,day,general_number,origin_number,origin_type,origin_code,created_at_local,created_at_utc,
    customer_name,customer_phone,destination_details,destination_meta_json,weather_json,items_json,
    subtotal_cents,freight_cents,total_cents,payment_method,fiscal_requested,fiscal_status,fiscal_json,
    production_status,payment_status,delivery_status,pagbank_checkout_id,record_state,
    scheduled_day,scheduled_time,room_production_release_required,scheduled_pix_required,tracking_token,
    billing_company_key,billing_company_name,billing_company_cnpj,billing_employee_key,billing_employee_name,billing_employee_code,
    billing_status,billing_received_cents,billing_total_cents,billing_discount_cents,billing_pricing_mode,billing_policy_snapshot_json
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(orderKey,counterDay,generalNumber,originNumber,type,destination[1],time,createdAtUtc,customerName,t(body.customer_phone || '', 80),destinationDetails,JSON.stringify(meta),'{}',JSON.stringify(items).slice(0,100000),subtotal,0,subtotal,method,0,'nao_solicitada','{}','aguardando','pendente','aguardando',null,'active',null,null,0,0,trackingToken,
      billing ? company.company_key : '',billing ? company.name : '',billing ? company.cnpj : '',billing ? employee.employee_key : '',billing ? employee.name : '',billing ? employee.code : '',billingStatus,0,billing ? subtotal : null,0,'none','{}').run();
  if (!write?.meta?.changes) throw paymentError('Não foi possível gravar o lançamento retroativo.', 500);
  await snapshotCosts(env, orderKey, items);
  const saved = await env.ORDER_DB.prepare("SELECT * FROM orders WHERE order_key=?").bind(orderKey).first();
  return row(saved);
}

function f123CashMenuChoices(product, input) {
  const choices=input?.choices===undefined?[]:input.choices;
  if(!Array.isArray(choices)||choices.length>6||choices.some(choice=>typeof choice!=='string'||choice.length>100)
    ||new Set(choices).size!==choices.length)throw paymentError('Confira as opções selecionadas no cardápio.');
  let unused=[...choices];
  const match=values=>{
    const chosen=unused.filter(option=>values.includes(option));
    unused=unused.filter(option=>!chosen.includes(option));
    return chosen;
  };
  const one=(values,requirement)=>{
    const selected=match(values);
    if(selected.length!==1)throw paymentError('Escolha '+requirement+' para '+product.name+'.');
    return selected[0];
  };
  const temperatures=['Bem passado','Ao ponto','Mal passado'];
  if(product.kind==='exec'){
    const sides=match(product.options);
    if(sides.length<1||sides.length>3)throw paymentError('Escolha de 1 a 3 acompanhamentos para '+product.name+'.');
    const beans=sides.filter(side=>side==='Feijão de caldo'||side==='Feijão tropeiro');
    if(beans.length>1)throw paymentError('Escolha somente um tipo de feijão para '+product.name+'.');
    if(/parmegiana/i.test(product.name))one(['Proteína: Carne','Proteína: Frango'],'a proteína');
    if(product.name==='Alcatra Acebolada')one(temperatures,'o ponto da carne');
  }
  if(product.kind==='salada')one(['Frango','Carne','Peixe'],'a proteína');
  if(product.kind==='chapada')one(['Carne desfiada','Frango desfiado'],'o recheio');
  if(product.kind==='completao'&&one(['Carne','Frango'],'a proteína')==='Carne')one(temperatures,'o ponto da carne');
  if(product.kind==='ovo')one(temperatures,'o ponto do ovo');
  if(product.kind==='burger')match(['Batata frita']);
  if(product.kind==='suco'){
    if(product.flavors.length)one(product.flavors,'o sabor');
    const milk=match(['Leite: Sim','Leite: Não']);
    if(milk.length>1)throw paymentError('Escolha se o suco terá leite.');
  }
  if(product.kind==='refri'){
    const brand=one(Object.keys(product.variants),'a marca');
    one(product.variants[brand].flatMap(type=>type==='zero'?['zero','Sem açúcar']:['normal','Com açúcar']),'o tipo');
  }
  if(unused.length)throw paymentError('Há uma opção indisponível para '+product.name+'.');
  return choices;
}

function f123CashMenuItems(catalog, order, selections) {
  const available=new Map(catalog.map(product=>[product.id,product]));
  return selections.map((input,index)=>{
    const product=available.get(input.menu_id||input.name);
    if(!product)throw paymentError('Um item deixou de estar disponível. Reabra o cardápio do Caixa.',409);
    if(!Number.isSafeInteger(input.quantity)||input.quantity<1||input.quantity>50)throw paymentError('Use quantidades de 1 a 50.');
    if(product.kind==='skewer'){
      const choices=f124SkewerSelection(product,input.choices??[]);
      return f124SkewerItem(product,{reference_id:`cash-${order.edit_count||0}-${index}`,quantity:input.quantity,image:''},choices,input.observation);
    }
    const choices=f123CashMenuChoices(product,input);
    const observation=t(input.observation||'',500).trim();
    const description=[choices.length?'Opções: '+choices.join(', '):'',observation?'Obs.: '+observation:''].filter(Boolean).join(' | ');
    const milkFee=product.kind==='suco'&&choices.includes('Leite: Sim')?Number(product.milk_fee_cents||0):0;
    return {reference_id:`cash-${order.edit_count||0}-${index}`,name:product.name,image:product.image||'',
      kitchen_item:product.kitchen_item,beverage:['Bebidas','Cafés'].includes(product.category),
      quantity:input.quantity,unit_amount:product.price_cents+milkFee,description};
  });
}

async function f123CashAddMenu(env, key, body, ctx) {
  const db=env.ORDER_DB;
  const actor=f123CashActor(body);
  const requestId=t(body.request_id||'',80);
  if(!PAYMENT_GROUP_ID.test(requestId)||!Array.isArray(body.items)||!body.items.length||body.items.length>50||body.items.some(item=>!item||typeof item!=='object')) {
    throw paymentError('Selecione de 1 a 50 itens do cardápio.');
  }
  const request={key,actor,items:body.items.map(({menu_id,name,quantity,choices,observation})=>({menu_id:menu_id||name,quantity,choices,observation}))};
  await f123CashEditSchema(db);
  const read=()=>db.prepare('SELECT * FROM orders WHERE order_key=?').bind(key).first();
  const existing=()=>db.prepare('SELECT request_json FROM cash_order_changes WHERE request_id=?').bind(requestId).first();
  const replay=async saved=>{
    if(saved.request_json!==JSON.stringify(request))throw paymentError('Este identificador já foi usado em outra alteração.',409);
    return row(await read());
  };
  const saved=await existing();
  if(saved)return replay(saved);
  const order=await read();
  if(!order)throw paymentError('Pedido não encontrado.',404);
  if(order.record_state!=='active'||f123CashSettled(order)||order.pagbank_checkout_id||scheduledPixRequired(order)) {
    throw paymentError('Adicione os itens a um pedido aberto e sem cobrança já emitida.',409);
  }
  const additions=f123CashMenuItems(await f123CashCatalog(db),order,request.items);
  const current=parse(order.items_json);
  if(!Array.isArray(current))throw paymentError('Não foi possível ler os itens deste pedido.',409);
  const metadata=parse(order.destination_meta_json||'{}');
  const counter=order.origin_type==='Balcao'&&metadata.from_menu!==true;
  const addKitchen=additions.some(isKitchenItem);
  const hasNextDelivery=order.delivery_status==='entregue';
  const nextProduction=addKitchen&&order.production_status==='pronto';
  const prior=counter?current.map(item=>({...item,kitchen_item:false})):
    nextProduction?current.map(item=>isKitchenItem(item)?{...item,production_status:'pronto'}:item):current;
  const items=JSON.stringify([...prior,...additions]);
  if(items.length>100000)throw paymentError('O pedido atingiu o limite de itens.',409);
  const addAmount=additions.reduce((sum,item)=>sum+item.quantity*item.unit_amount,0);
  const packaging=['Quarto','Retirada'].includes(order.origin_type)?additions.reduce((sum,item)=>sum+(isKitchenItem(item)?item.quantity*200:0),0):0;
  const subtotal=c(order.subtotal_cents)+addAmount;
  const freight=c(order.freight_cents)+packaging;
  const total=c(order.total_cents)+addAmount+packaging;
  const destination=JSON.stringify({...metadata,...(packaging?{packaging_cents:c(metadata.packaging_cents)+packaging}:{}),...(counter?{from_menu:true}:{})});
  const delivery=hasNextDelivery?JSON.stringify(Object.fromEntries(prior.map((item,index)=>[index,Array.from({length:Math.max(1,Number(item.quantity)||1)},(_,unit)=>unit+1)]))):order.delivery_items_json;
  await seabraPixDb(db);
  const guardedFields=[...PAYMENT_ORDER_SNAPSHOT_FIELDS,'production_status','delivery_status','delivery_items_json',
    'subtotal_cents','freight_cents','pagbank_checkout_id','scheduled_pix_required'];
  const predicate=guardedFields.map(field=>`o.${field} IS ?`).join(' AND ');
  const guard=`EXISTS (SELECT 1 FROM orders o WHERE o.order_key=? AND ${predicate} AND ${f123CashOpenPixCondition('o.order_key')})`;
  const update=db.prepare(`UPDATE orders SET items_json=?,subtotal_cents=?,freight_cents=?,total_cents=?,destination_meta_json=?,
    delivery_items_json=?,delivery_status=?,delivered_at_utc=?,production_status=?,ready_at_utc=?,
    edit_count=COALESCE(edit_count,0)+1,last_edit_at_utc=CURRENT_TIMESTAMP,updated_at_utc=CURRENT_TIMESTAMP WHERE order_key=?`)
    .bind(items,subtotal,freight,total,destination,delivery??null,hasNextDelivery?'aguardando':order.delivery_status,
      hasNextDelivery?null:order.delivered_at_utc,nextProduction?'aguardando':order.production_status,nextProduction?null:order.ready_at_utc,key);
  const snapshot=f123CashAuditInsert(db,requestId,key,'menu-add',actor,{items:prior,total:order.total_cents},
    {additions,total},request,guard,[key,...guardedFields.map(field=>order[field]??null)]);
  try{await db.batch([snapshot,update]);}
  catch(error){
    const priorRequest=await existing();
    if(priorRequest)return replay(priorRequest);
    if(String(error?.message||error).includes('NOT NULL constraint failed: cash_order_changes.request_id')) {
      throw paymentError('O pedido mudou ou tem Pix aberto. Confira o Caixa e tente novamente.',409);
    }
    throw error;
  }
  if(ctx?.waitUntil)ctx.waitUntil(snapshotCosts(env,key,additions));
  return row(await read());
}

function f123PaymentFiscalLocked(payment, order) {
  const status=f123CashMethodKey(payment.fiscal_status||order?.fiscal_status);
  const data=payment.fiscal_data||parse(order?.fiscal_json||'{}');
  return Boolean(payment.fiscal_issued||payment.fiscal_result||/(?:emitid|autorizad|denegad|cancelad)/.test(status)||
    data?.chave_acesso||data?.access_key||data?.protocolo||data?.xml_url||data?.numero_nota||data?.numero_nf);
}

function f123PaymentChangeMethodAllowed(payment, order) {
  return !payment.complimentary&&!payment.provider&&!payment.provider_charge&&!String(payment.group_id||payment.id||'').startsWith('pix-review-')
    &&!order.pagbank_checkout_id&&!scheduledPixRequired(order)&&!f123PaymentFiscalLocked(payment,order);
}

function f123CashPaidSnapshot(order, paymentId) {
  const history=parse(order.payment_allocations_json);
  const payments=Array.isArray(history)?history:[];
  if(paymentId) {
    const payment=payments.find(entry=>entry.payment_id===paymentId);
    if(!payment||!c(payment.amount_cents)||payment.complimentary)throw paymentError('Recebimento não encontrado no histórico.',404);
    return {payments,payment};
  }
  if(payments.length||order.payment_status!=='pago'||!c(order.total_cents))throw paymentError('Selecione um recebimento do histórico.',409);
  return {payments,payment:{payment_method:order.payment_method,note:order.payment_note||'',amount_cents:order.total_cents}};
}

async function f123ChangePaymentHistory(env, key, body) {
  const db=env.ORDER_DB;
  const actor=f123CashActor(body);
  const paymentId=t(body.payment_id||'',120);
  const method=t(body.payment_method||'',80).trim();
  const note=typeof body.note==='string'?t(body.note,1000).trim():undefined;
  if(!method&&note===undefined)throw paymentError('Escolha a forma de pagamento ou escreva uma observação.');
  await f123CashEditSchema(db);
  const read=()=>db.prepare('SELECT * FROM orders WHERE order_key=?').bind(key).first();
  const original=await read();
  if(!original)throw paymentError('Pedido não encontrado.',404);
  const {payment}=f123CashPaidSnapshot(original,paymentId);
  const hasGroup=Boolean(payment.group_id);
  let saved=null, group=null;
  if(hasGroup) {
    await ensurePaymentGroupSchema(db);
    saved=await savedPaymentGroup(db,payment.group_id);
    if(!saved)throw paymentError('O pagamento agrupado está indisponível.',409);
    group=parse(saved.group_json);
    if(!Array.isArray(group.orders)||!group.orders.length||group.complimentary)throw paymentError('O pagamento agrupado não pode ser corrigido.',409);
  }
  const baseline=group?.payment_method||payment.payment_method;
  const changing=Boolean(method&&method!==baseline);
  if(!changing&&(note===undefined||note===(group?.note??payment.note??''))) {
    return {order:row(original),payment,...group?{group}:{}};
  }
  if(changing&&!f123ManualMethods.has(f123CashMethodKey(method)))throw paymentError('Escolha uma forma de pagamento válida.');
  const keys=group?group.orders.map(order=>order.order_key):[key];
  const rows=group?await selectPaymentOrders(db,keys):[original];
  if(rows.length!==keys.length)throw paymentError('Um pedido do pagamento agrupado ficou indisponível.',409);
  const correction={responsible_name:actor.name,reason:actor.reason,created_at_utc:new Date().toISOString()};
  const fields={...changing?{payment_method:method}:{},...note!==undefined?{note}:{},last_correction:correction};
  const touched=rows.map(order=>{
    const details=f123CashPaidSnapshot(order,group?(parse(order.payment_allocations_json).find(p=>p.group_id===group.id)?.payment_id||''):paymentId);
    if(group&&details.payment.group_id!==group.id)throw paymentError('Um recebimento do grupo mudou. Atualize e tente de novo.',409);
    if(changing&&(!f123PaymentChangeMethodAllowed(details.payment,order)||group&&!f123PaymentChangeMethodAllowed(group,order))) {
      throw paymentError('A forma deste pagamento é vinculada à cobrança do banco ou a um documento fiscal já emitido. Você pode acrescentar uma observação.',409);
    }
    const updated={...details.payment,...fields};
    if(details.payments.length) {
      const allocationJson=JSON.stringify(details.payments.map(entry=>entry===details.payment?updated:entry));
      if(allocationJson.length>100000)throw paymentError('O histórico de pagamentos atingiu seu limite.',409);
      return {order,prior:details.payment,updated,statement:db.prepare('UPDATE orders SET payment_allocations_json=?,updated_at_utc=CURRENT_TIMESTAMP WHERE order_key=?').bind(allocationJson,order.order_key)};
    }
    return {order,prior:details.payment,updated,statement:db.prepare('UPDATE orders SET payment_method=?,payment_note=?,updated_at_utc=CURRENT_TIMESTAMP WHERE order_key=?').bind(updated.payment_method,updated.note||'',order.order_key)};
  });
  const updatedGroup=group?{...group,...fields}:null;
  const guarded=['payment_allocations_json','payment_method','payment_note','payment_status','total_cents','payment_paid_cents',
    'fiscal_json','fiscal_status','pagbank_checkout_id','scheduled_pix_required'];
  const snapshot=JSON.stringify(rows.map(order=>Object.fromEntries(['order_key',...guarded].map(field=>[field,order[field]??null]))));
  const checks=guarded.map(field=>`o.${field} IS json_extract(snapshot.value,'$.${field}')`).join(' AND ');
  let guard=`(SELECT COUNT(*) FROM orders o JOIN json_each(?) snapshot ON o.order_key=json_extract(snapshot.value,'$.order_key') WHERE ${checks})=?`;
  const bindings=[snapshot,keys.length];
  const updates=touched.map(touch=>touch.statement);
  if(group) {
    guard+=' AND EXISTS (SELECT 1 FROM cash_payment_groups WHERE group_id=? AND group_json=?)';
    bindings.push(group.id,saved.group_json);
    updates.push(db.prepare('UPDATE cash_payment_groups SET group_json=? WHERE group_id=?').bind(JSON.stringify(updatedGroup),group.id));
  }
  const request={key,paymentId,method,note};
  const audit=f123CashAuditInsert(db,crypto.randomUUID(),key,'payment-history',actor,
    touched.map(touch=>({order_key:touch.order.order_key,payment:touch.prior})),
    touched.map(touch=>({order_key:touch.order.order_key,payment:touch.updated})),request,guard,bindings);
  try{await db.batch([audit,...updates]);}
  catch(error){
    if(String(error?.message||error).includes('NOT NULL constraint failed: cash_order_changes.request_id')) {
      throw paymentError('O recebimento foi atualizado. Confira o histórico e tente novamente.',409);
    }
    throw error;
  }
  return {order:row(await read()),payment:touched.find(touch=>touch.order.order_key===key)?.updated,...updatedGroup?{group:updatedGroup}:{}};
}

async function f123CashRoute(request, env, url, headers, ctx) {
  if(url.pathname==='/staff-orders/menu-catalog'&&request.method==='GET') {
    return J({ok:true,items:await f123CashCatalog(env.ORDER_DB)},200,headers);
  }
  const match=url.pathname.match(/^\/staff-orders\/([^/]+)\/(menu-add|payment-history)$/);
  if(!match||request.method!=='POST')return null;
  const key=decodeURIComponent(match[1]);
  const body=await request.json().catch(()=>null);
  if(!body||Array.isArray(body)||typeof body!=='object')return J({ok:false,erro:'Dados do Caixa inválidos.'},400,headers);
  try {
    const result=match[2]==='menu-add'?{order:await f123CashAddMenu(env,key,body,ctx)}:await f123ChangePaymentHistory(env,key,body);
    return J({ok:true,...result},200,headers);
  }catch(error){
    if(error.paymentStatus)return J({ok:false,erro:error.message},error.paymentStatus,headers);
    throw error;
  }
}

const F124_SKEWER_MODES = Object.freeze({simples:'Simples',completao:'Completão'});
const F124_SKEWER_FLAVORS = Object.freeze({
  cupim:{label:'Cupim',cost_cents:800},
  alcatra:{label:'Alcatra',cost_cents:700},
  frango:{label:'Frango',cost_cents:500},
  coracao:{label:'Coração',cost_cents:700},
  'lombinho-suino':{label:'Lombinho suíno',cost_cents:800},
  'lombinho-frango':{label:'Lombinho de frango',cost_cents:800},
  'carne-sol-queijo':{label:'Carne de sol com queijo',cost_cents:800},
});
const F124_SKEWER_SETTING = 'skewer_menu';

function f124SkewerLabel(mode, flavor) {
  return 'Espetinho '+F124_SKEWER_MODES[mode]+' · '+F124_SKEWER_FLAVORS[flavor].label;
}

function f124SkewerSettings(input={}, revision=0) {
  if (!input || typeof input!=='object' || Array.isArray(input)) throw paymentError('Confira a configuração dos espetinhos.');
  const modes={};
  for (const [key,label] of Object.entries(F124_SKEWER_MODES)) {
    const mode=input.modes?.[key] ?? {};
    if (!mode || typeof mode!=='object' || Array.isArray(mode)) throw paymentError('Confira a configuração do espetinho '+label+'.');
    const sides=mode.sides ?? [];
    if (!Array.isArray(sides) || sides.length>18 || sides.some(value=>typeof value!=='string'||!value.trim()||value.trim().length>60||/[\x00-\x1f\x7f]/.test(value))) {
      throw paymentError('Informe até 18 acompanhamentos válidos para o espetinho '+label+'.');
    }
    const names=sides.map(value=>value.trim());
    if(new Set(names.map(value=>value.toLocaleLowerCase('pt-BR'))).size!==names.length)throw paymentError('Remova os acompanhamentos repetidos do espetinho '+label+'.');
    const side_count=mode.side_count ?? 0;
    if(!Number.isSafeInteger(side_count) || side_count<0 || side_count>Math.min(6,names.length)) {
      throw paymentError('Confira a quantidade de acompanhamentos do espetinho '+label+'.');
    }
    const prices={};
    for (const flavor of Object.keys(F124_SKEWER_FLAVORS)) {
      const price=mode.prices?.[flavor];
      if(price==null||price==='')prices[flavor]=null;
      else if(!Number.isSafeInteger(price)||price<1||price>1000000)throw paymentError('Informe um preço de venda válido para '+f124SkewerLabel(key,flavor)+'.');
      else prices[flavor]=price;
    }
    modes[key]={enabled:mode.enabled===true,side_count,sides:names,prices};
  }
  const flavors=Object.fromEntries(Object.entries(F124_SKEWER_FLAVORS).map(([id,flavor])=>[
    id,{...flavor,enabled:input.flavors?.[id]?.enabled!==false},
  ]));
  return {modes,flavors,revision};
}

async function f124ReadSkewerSettings(db) {
  const row=await db.prepare('SELECT value_json FROM app_settings WHERE setting_key=?').bind(F124_SKEWER_SETTING).first();
  const value=row?parse(row.value_json):{};
  return {saved:row?.value_json,settings:f124SkewerSettings(value,Number(value.revision)||0)};
}

async function f124SkewerRoute(request,env,url,headers) {
  if(url.pathname!=='/skewer-settings')return null;
  await initDb(env);
  const db=env.ORDER_DB;
  const {saved,settings}=await f124ReadSkewerSettings(db);
  if(request.method==='GET') {
    if(url.searchParams.get('view')==='menu') {
      const flavors=Object.fromEntries(Object.entries(settings.flavors).map(([id,{label,enabled}])=>[id,{label,enabled}]));
      return J({ok:true,settings:{modes:settings.modes,flavors}},200,headers);
    }
    return J({ok:true,settings},200,headers);
  }
  if(request.method!=='PATCH')return J({ok:false,erro:'Operação indisponível.'},405,headers);
  const body=await request.json().catch(()=>null);
  if(!body||typeof body!=='object'||Array.isArray(body))return J({ok:false,erro:'Confira a configuração dos espetinhos.'},400,headers);
  const next=body.settings??body;
  const conflict=()=>J({ok:false,erro:'A configuração dos espetinhos mudou. Atualize a página antes de salvar.'},409,headers);
  if(next.revision!=null&&next.revision!==settings.revision)return conflict();
  const updated=f124SkewerSettings(next,settings.revision+1);
  const json=JSON.stringify(updated);
  const write=saved==null
    ? await db.prepare('INSERT OR IGNORE INTO app_settings(setting_key,value_json) VALUES(?,?)').bind(F124_SKEWER_SETTING,json).run()
    : await db.prepare('UPDATE app_settings SET value_json=?,updated_at_utc=CURRENT_TIMESTAMP WHERE setting_key=? AND value_json=?')
      .bind(json,F124_SKEWER_SETTING,saved).run();
  return write.meta?.changes===1?J({ok:true,settings:updated},200,headers):conflict();
}

function f124SkewerProducts(settings) {
  const products=[];
  for (const [mode,config] of Object.entries(settings.modes)) {
    if (!config.enabled) continue;
    for (const [flavor,choice] of Object.entries(settings.flavors)) {
      const price_cents=config.prices[flavor];
      if(!choice.enabled||!(price_cents>0))continue;
      products.push({id:'skewer:'+mode+':'+flavor,name:f124SkewerLabel(mode,flavor),category:'Espetinhos',kind:'skewer',
        price_cents,kitchen_item:true,skewer:{mode,flavor,side_count:config.side_count,sides:config.sides}});
    }
  }
  return products;
}

function f124SkewerSelection(product, choices) {
  if(!Array.isArray(choices)||choices.length!==product.skewer.side_count||new Set(choices).size!==choices.length
    ||choices.some(choice=>typeof choice!=='string'||!product.skewer.sides.includes(choice))) {
    throw paymentError('Confira os acompanhamentos de '+product.name+'.');
  }
  return choices.slice();
}

function f124SkewerItem(product, items, choices, observation) {
  const {mode,flavor}=product.skewer;
  const note=t(observation||'',300).trim();
  const description=[choices.length?'Opções: '+choices.join(', '):'',note?'Obs.: '+note:''].filter(Boolean).join(' | ');
  return {...items,name:product.name,unit_amount:product.price_cents,kitchen_item:true,beverage:false,description,
    skewer:{mode,flavor,sides:choices},unit_cost_cents:F124_SKEWER_FLAVORS[flavor].cost_cents};
}

function f124IsSkewer(item) {
  return !!item && (item.skewer!=null || /^espetinho\s+(?:simples|complet[aã]o)(?:\s|$)/i.test(String(item.name||'')));
}

function f124SavedSkewer(item) {
  const {mode,flavor,sides}=item?.skewer||{};
  if(!Object.hasOwn(F124_SKEWER_MODES,mode)||!Object.hasOwn(F124_SKEWER_FLAVORS,flavor)||!Array.isArray(sides))return null;
  const name=f124SkewerLabel(mode,flavor);
  if(item.name!==name||!Number.isSafeInteger(item.unit_cost_cents)||item.unit_cost_cents<1)return null;
  return {id:'skewer:'+mode+':'+flavor,name,price_cents:item.unit_amount,skewer:{mode,flavor,side_count:sides.length,sides}};
}

async function f124ResolveSkewerOrder(db, body) {
  if(!Array.isArray(body?.items)||!body.items.some(f124IsSkewer))return;
  const requestId=body.scheduled_for==null?'':String(body.scheduled_request_id||'').toLowerCase();
  const locked=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId)
    ? await findScheduledPixOrder(db,requestId) : null;
  const saved=locked ? parse(locked.items_json) : [];
  const products=locked?[]:f124SkewerProducts((await f124ReadSkewerSettings(db)).settings);
  body.items=body.items.map((item,index)=>{
    if(!f124IsSkewer(item))return item;
    const {mode,flavor,sides}=item.skewer||{};
    const id='skewer:'+mode+':'+flavor;
    const product=locked?f124SavedSkewer(saved[index]):products.find(entry=>entry.id===id);
    if(!product||product.id!==id)throw paymentError('Um espetinho deixou de estar disponível. Atualize o cardápio antes de enviar.',409);
    if(item.unit_amount!==product.price_cents)throw paymentError('O preço de '+product.name+' mudou. Atualize o cardápio antes de enviar.',409);
    if(!Number.isSafeInteger(item.quantity)||item.quantity<1||item.quantity>50)throw paymentError('Confira a quantidade de '+product.name+'.');
    const choices=f124SkewerSelection(product,sides);
    if(locked&&JSON.stringify(choices)!==JSON.stringify(product.skewer.sides))throw paymentError('Esta cobrança Pix já está vinculada a outro pedido.',409);
    const fields={reference_id:t(item.reference_id||index+1,100),image:'',quantity:item.quantity};
    const result=f124SkewerItem(product,fields,choices,item.observation);
    if(locked)result.unit_cost_cents=saved[index].unit_cost_cents;
    return result;
  });
  if(JSON.stringify(body.items).length>100000)throw paymentError('O pedido atingiu o limite de itens.');
  if(body.scheduled_for==null){
    if(body.items.some(item=>!item||!Number.isSafeInteger(item.quantity)||item.quantity<1||!Number.isSafeInteger(item.unit_amount)||item.unit_amount<0)){
      throw paymentError('Confira os itens e os preços deste pedido.');
    }
    const subtotal=body.items.reduce((sum,item)=>sum+item.quantity*item.unit_amount,0);
    const type=body.destination?.type;
    const delivery=type==='Entrega'?Number(body.destination?.meta?.delivery_fee_cents||0):0;
    const packaging=['Quarto','Retirada','Entrega'].includes(type)
      ?body.items.reduce((sum,item)=>sum+(isKitchenItem(item)?item.quantity*200:0),0):0;
    const service=type==='Quarto'?300:0;
    const fees=delivery+packaging+service;
    if(!Number.isSafeInteger(subtotal)||!Number.isSafeInteger(fees)||fees<0||delivery<0||body.subtotal_cents!==subtotal||body.freight_cents!==fees
      ||body.total_cents!==subtotal+fees)throw paymentError('Confira o total e as taxas deste pedido.');
  }
}

async function f128ValidateJuicePricing(db, body) {
  if(!Array.isArray(body?.items)) return;
  const stored=await db.prepare("SELECT value_json FROM app_settings WHERE setting_key='drink_settings'").first();
  const settings=parse(stored?.value_json||"{}");
  const milkFee=Number.isSafeInteger(Number(settings?.juice_milk_fee_cents))?Math.max(0,Number(settings.juice_milk_fee_cents)):0;
  for(const item of body.items){
    if(String(item?.name||'').trim().toLocaleLowerCase('pt-BR')!=='suco') continue;
    const milk=/\bLeite:\s*Sim\b/i.test(String(item.description||''));
    const expected=800+(milk?milkFee:0);
    if(!Number.isSafeInteger(Number(item.unit_amount))||Number(item.unit_amount)!==expected){
      throw paymentError('O preço do suco mudou. Atualize o cardápio antes de enviar.',409);
    }
  }
}

function f128DuplicatePhone(value) {
  const digits=String(value||'').replace(/\D/g,'');
  if(/^55[1-9]\d\d{8,9}$/.test(digits))return digits.slice(2);
  return /^[1-9]\d\d{8,9}$/.test(digits)?digits:'';
}

function f128DuplicateLine(item) {
  return {
    name:t(item?.name||'',120),
    quantity:Math.max(1,Math.floor(Number(item?.quantity)||1)),
    unit_amount:Number.isSafeInteger(Number(item?.unit_amount))?Number(item.unit_amount):c(item?.unit_amount),
    description:t(item?.description||'',600),
    kitchen_item:item?.kitchen_item===true,
    beverage:item?.beverage===true,
  };
}

function f128DuplicateFingerprint(source) {
  const row=source && source.origin_type ? source : null;
  const destination=row ? {type:row.origin_type,details:row.destination_details} : (source?.destination||{});
  const items=row ? parse(row.items_json||'[]') : source?.items;
  const scheduled=row
    ? (row.scheduled_day ? {day:row.scheduled_day,time:row.scheduled_time||''} : null)
    : (source?.scheduled_for ? {day:source.scheduled_for.day||'',time:source.scheduled_for.time||''} : null);
  const rawDetails=String(destination.details||'').trim();
  const details=rawDetails.replace(/\s*[•|]\s*WhatsApp\s*:\s*.+$/i,'').trim();
  return JSON.stringify({
    phone:f128DuplicatePhone(row?row.customer_phone:source?.customer?.phone),
    type:t(destination.type||'',40),
    details:t(details,800),
    scheduled,
    items:(Array.isArray(items)?items:[]).map(f128DuplicateLine),
  });
}

async function f128RecentDuplicateOrder(db, body) {
  const phone=f128DuplicatePhone(body?.customer?.phone);
  if(!phone)return null;
  const candidates=await db.prepare("SELECT * FROM orders WHERE created_at_utc>=datetime('now','-10 minutes') AND COALESCE(record_state,'active')='active' ORDER BY created_at_utc DESC LIMIT 100").all();
  const fingerprint=f128DuplicateFingerprint(body);
  return (candidates.results||[]).find(order=>f128DuplicatePhone(order.customer_phone)===phone && f128DuplicateFingerprint(order)===fingerprint)||null;
}

function f124PreserveSkewerItems(savedJson, proposed) {
  if(!Array.isArray(proposed))return proposed;
  const saved=parse(savedJson);
  for(let index=0;index<Math.max(saved.length,proposed.length);index++) {
    const before=saved[index],after=proposed[index];
    if(!f124SavedSkewer(before)&&!after?.skewer)continue;
    if(!f124SavedSkewer(before)||after?.name!==before.name||after?.unit_amount!==before.unit_amount||after?.quantity!==before.quantity) {
      throw paymentError('Use os itens do cardápio do Caixa para incluir outro espetinho. O preço e a quantidade já registrados ficam preservados.',409);
    }
    proposed[index]=before;
  }
  return proposed;
}

function f124SkewerUnitCost(item) {
  return f124SavedSkewer(item) ? item.unit_cost_cents : 0;
}

function f124SkewerSoldCost(order, complimentaryValue, cutoff) {
  const items=parse(order.items_json);
  if(!Array.isArray(items))return 0;
  if(!complimentaryValue)return items.reduce((sum,item)=>sum+f124SkewerUnitCost(item)*Math.max(1,Number(item?.quantity)||1),0);
  const allocations=parse(order.payment_allocations_json);
  if(!Array.isArray(allocations))return 0;
  return allocations.filter(payment=>!payment.complimentary && (dailyCloseStamp(payment.created_at_utc)?.getTime()??Infinity)<=cutoff)
    .flatMap(payment=>payment.items||[]).reduce((sum,line)=>sum+f124SkewerUnitCost(items[line.item_index])*Math.max(0,Number(line.quantity)||0),0);
}

function paymentError(message,status=400){
  return Object.assign(new Error(message),{paymentStatus:status});
}

function tableForPayment(order){
  if(order.origin_type!=="Mesa")return null;
  const table=String(parse(order.destination_meta_json)?.table??"").trim();
  const number=Number(/^\d+$/.test(table)?table:String(order.destination_details||"").match(/\bmesa\s*[:#-]?\s*(\d+)\b/i)?.[1]);
  return Number.isSafeInteger(number)&&number>0?number:null;
}

function paymentAllocation(order,selection,verifiedSelectedAmount=null){
  if((order.record_state||"active")!=="active"||f123CashSettled(order)){
    throw paymentError("Um dos pedidos selecionados já foi pago, cancelado ou inativado. Atualize a fila.",409);
  }
  const items=parse(order.items_json),allocations=parse(order.payment_allocations_json);
  if(!Array.isArray(items)||!Array.isArray(allocations))throw paymentError("Não foi possível ler os itens e pagamentos do pedido.",409);
  const used=new Map();
  for(const payment of allocations){
    for(const line of Array.isArray(payment?.items)?payment.items:[]){
      const index=Number(line.item_index),quantity=Math.max(0,Math.floor(Number(line.quantity)||0));
      used.set(index,(used.get(index)||0)+quantity);
    }
  }
  const available=items.map((item,index)=>Math.max(0,Math.floor(Number(item.quantity)||1)-(used.get(index)||0)));
  const selected=selection.full?available.map((quantity,item_index)=>({item_index,quantity})).filter(line=>line.quantity>0):selection.items;
  if(!selection.full&&!selected.length)throw paymentError("Selecione pelo menos um item para pagamento.");
  const picked=new Map();
  const lines=selected.map(({item_index,quantity})=>{
    if(quantity>(available[item_index]||0))throw paymentError("A quantidade escolhida já não está disponível. Atualize a fila.",409);
    if(picked.has(item_index))throw paymentError("O mesmo item foi selecionado mais de uma vez.");
    picked.set(item_index,quantity);
    const item=items[item_index],unit=c(item.unit_amount);
    return {item_index,name:t(item.name||"Item",120),quantity,unit_amount:unit,total_cents:unit*quantity};
  });
  const total=c(order.total_cents);
  const previouslyPaid=c(order.payment_paid_cents)||allocations.reduce((sum,payment)=>sum+c(payment?.amount_cents),0);
  const remaining=total-previouslyPaid;
  const itemsTotal=lines.reduce((sum,line)=>sum+line.total_cents,0);
  const allSelected=available.every((quantity,index)=>quantity===(picked.get(index)||0));
  const extra=verifiedSelectedAmount===itemsTotal&&!selection.full?0:allSelected?Math.max(0,remaining-itemsTotal):0;
  const amount=itemsTotal+extra;
  if(!Number.isSafeInteger(amount)||amount<=0||amount>remaining){
    throw paymentError("O valor selecionado não confere com o saldo do pedido. Atualize a fila.",409);
  }
  const paid=previouslyPaid+amount;
  return {allocations,lines,amount,extra,paid,status:paid===total?"pago":"parcial"};
}

function readPaymentSelection(orders){
  if(!Array.isArray(orders)||orders.length<1||orders.length>50)throw paymentError("Selecione de 1 a 50 pedidos.");
  const keys=new Set();
  return orders.map(order=>{
    const order_key=String(order?.order_key??"");
    if(!order_key||order_key.length>120||keys.has(order_key))throw paymentError("A seleção contém um pedido inválido ou repetido.");
    keys.add(order_key);
    if(order.full===true)return {order_key,full:true};
    if(!Array.isArray(order.items)||order.items.length<1||order.items.length>200)throw paymentError("Selecione os itens do pedido.");
    const items=order.items.map(item=>{
      const {item_index,quantity}=item||{};
      if(!Number.isSafeInteger(item_index)||item_index<0||!Number.isSafeInteger(quantity)||quantity<1)throw paymentError("Item ou quantidade inválida.");
      return {item_index,quantity};
    }).sort((a,b)=>a.item_index-b.item_index);
    return {order_key,items};
  }).sort((a,b)=>a.order_key.localeCompare(b.order_key));
}

function paymentGroupFields(body){
  const id=String(body.request_id||"");
  if(!PAYMENT_GROUP_ID.test(id))throw paymentError("Identificador de pagamento inválido.");
  const orders=readPaymentSelection(body.orders);
  const expected=body.expected_amount_cents;
  if(!Number.isSafeInteger(expected)||expected<1)throw paymentError("O total apresentado no caixa é inválido.");
  const payment_method=String(body.payment_method??"").trim();
  if(!payment_method||payment_method.length>80)throw paymentError("Escolha a forma de pagamento.");
  const fiscal_requested=body.fiscal_requested===true;
  const raw=body.fiscal_data;
  const fiscal_data=fiscal_requested&&raw&&typeof raw==="object"&&!Array.isArray(raw)
    ?Object.fromEntries(Object.keys(raw).sort().map(key=>[t(key,80),t(raw[key],500).trim()])):{};
  if(JSON.stringify(fiscal_data).length>10000)throw paymentError("Os dados fiscais excedem o limite permitido.");
  const billing_requested=f123CashMethodKey(payment_method)==="faturamento";
  const billing_company_key=t(body.billing_company_key||"",100).trim();
  const billing_employee_key=t(body.billing_employee_key||"",100).trim();
  const billing_use_discount=body.billing_use_discount===true;
  if(billing_requested&&(!billing_company_key||!billing_employee_key))throw paymentError("Selecione a empresa e o empregado do faturamento.");
  const payment_date=String(body.payment_date||B().day).trim();
  const recorded_at_utc=actionDateUtc(payment_date,"data do pagamento");
  return {id,orders,expected,payment_method,fiscal_requested,fiscal_data,billing_requested,billing_company_key,billing_employee_key,billing_use_discount,payment_date,recorded_at_utc};
}

async function billingSelection(db,companyKey,employeeKey){
  const company=await db.prepare("SELECT * FROM billing_companies WHERE company_key=? AND active=1").bind(companyKey).first();
  if(!company)throw paymentError("Empresa de faturamento não encontrada ou inativa.",404);
  const employee=await db.prepare("SELECT * FROM billing_employees WHERE employee_key=? AND company_key=? AND active=1").bind(employeeKey,companyKey).first();
  if(!employee)throw paymentError("Empregado de faturamento não encontrado ou inativo.",404);
  return {company,employee};
}

function billingPolicy(company){
  const asArray=value=>{const parsed=Array.isArray(value)?value:parse(value||'[]');return Array.isArray(parsed)?parsed:[]};
  const discountItems=asArray(company?.discount_items_json).map(item=>typeof item==='string'?item:t(item?.name||'',160).trim()).filter(Boolean);
  const fixedItems=asArray(company?.fixed_items_json).map(item=>{
    if(typeof item==='string')return {name:item,price_cents:0};
    return {name:t(item?.name||'',160).trim(),price_cents:Math.max(0,c(item?.price_cents||0)),exclusive:item?.exclusive===true};
  }).filter(item=>item.name);
  return {
    discount_enabled:Number(company?.discount_enabled||0)===1,
    discount_percent:Math.min(100,Math.max(0,Number(company?.discount_percent||0))),
    discount_scope:['all','selected'].includes(String(company?.discount_scope||''))?String(company.discount_scope):'none',
    discount_items:discountItems,
    pricing_mode:['unit','meal'].includes(String(company?.pricing_mode||''))?String(company?.pricing_mode):'none',
    fixed_meal_cents:Math.max(0,c(company?.fixed_meal_cents||0)),
    fixed_items:fixedItems,
    company_menu_enabled:Number(company?.company_menu_enabled||0)===1
  };
}

function billingNameKey(value){return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/gi,' ').trim().toLocaleLowerCase('pt-BR');}

function billingAgreementForOrder(order,company,useDiscount=false){
  const policy=billingPolicy(company),items=parse(order?.items_json||'[]');
  const lines=Array.isArray(items)?items:[],fixed=new Map(policy.fixed_items.map(item=>[billingNameKey(item.name),item])),selected=new Set(policy.discount_items.map(billingNameKey));
  const baseSubtotal=lines.reduce((sum,item)=>sum+c(item?.unit_amount||0)*Math.max(1,Math.floor(Number(item?.quantity)||1)),0);
  let subtotal=0,discount=0,mealApplied=false;
  const matchedMeal=policy.pricing_mode==='meal'&&policy.fixed_meal_cents>0&&lines.some(item=>fixed.has(billingNameKey(item?.name)));
  for(const item of lines){
    const quantity=Math.max(1,Math.floor(Number(item?.quantity)||1)),unit=c(item?.unit_amount||0),line=unit*quantity,key=billingNameKey(item?.name),fixedItem=fixed.get(key);
    if(matchedMeal&&fixedItem){
      if(!mealApplied){subtotal+=policy.fixed_meal_cents;mealApplied=true;discount+=Math.max(0,line-policy.fixed_meal_cents)}
      else discount+=line;
      continue;
    }
    if(policy.pricing_mode==='unit'&&fixedItem&&fixedItem.price_cents>0){const adjusted=fixedItem.price_cents*quantity;subtotal+=adjusted;discount+=Math.max(0,line-adjusted);continue}
    const eligible=useDiscount&&policy.discount_enabled&&policy.discount_percent>0&&(policy.discount_scope==='all'||(policy.discount_scope==='selected'&&selected.has(key)));
    if(eligible){const adjusted=Math.max(0,Math.round(line*(100-policy.discount_percent)/100));subtotal+=adjusted;discount+=line-adjusted}
    else subtotal+=line;
  }
  const fees=Math.max(0,c(order?.total_cents||0)-c(order?.subtotal_cents||baseSubtotal));
  const total=Math.max(0,subtotal+fees);
  return {total_cents:total,subtotal_cents:subtotal,fees_cents:fees,discount_cents:Math.max(0,discount),pricing_mode:policy.pricing_mode,policy};
}

const PAYMENT_ORDER_SNAPSHOT_FIELDS=["items_json","payment_allocations_json","payment_paid_cents","payment_status","total_cents","billing_total_cents","billing_discount_cents","billing_pricing_mode","record_state","destination_meta_json","destination_details","origin_type","day"];
const PAYMENT_WRITE_SQL=`UPDATE orders SET payment_allocations_json=?,payment_paid_cents=?,payment_status=?,
  paid_at_utc=CASE WHEN ?='pago' THEN COALESCE(?,paid_at_utc) ELSE paid_at_utc END,
  updated_at_utc=CURRENT_TIMESTAMP WHERE order_key=?`;

async function selectPaymentOrders(db,keys){
  const result=await db.prepare("SELECT * FROM orders WHERE order_key IN (SELECT value FROM json_each(?))").bind(JSON.stringify(keys)).all();
  return result.results||[];
}

async function savedPaymentGroup(db,id){
  return db.prepare("SELECT request_json,group_json FROM cash_payment_groups WHERE group_id=?").bind(id).first();
}

async function createPaymentGroup(db,body,verifiedPerItemPix=false){
  const {id,orders,expected,payment_method,fiscal_requested,fiscal_data,billing_requested,billing_company_key,billing_employee_key,billing_use_discount,payment_date,recorded_at_utc}=paymentGroupFields(body);
  const billing=billing_requested?await billingSelection(db,billing_company_key,billing_employee_key):null;
  const requestJson=JSON.stringify({orders,expected,payment_method,payment_date,fiscal_requested,fiscal_data,billing_company_key:billing_company_key||"",billing_employee_key:billing_employee_key||"",billing_use_discount});
  if(f123CashMethodKey(payment_method)==="gratuito") return f123CashComplimentary(db,body,{id,orders,expected,requestJson});
  const keys=orders.map(order=>order.order_key);
  await ensurePaymentGroupSchema(db);
  const replay=async saved=>{
    if(saved.request_json!==requestJson)throw paymentError("Este identificador já foi usado em outro pagamento.",409);
    return {group:parse(saved.group_json),orders:(await selectPaymentOrders(db,keys)).map(row)};
  };
  const saved=await savedPaymentGroup(db,id);
  if(saved)return replay(saved);
  const rows=await selectPaymentOrders(db,keys);
  if(rows.length!==orders.length)throw paymentError("Um dos pedidos selecionados não foi encontrado.",404);
  if(rows.length>1){
    const table=tableForPayment(rows[0]),day=rows[0].day;
    if(!table||!day||rows.some(order=>tableForPayment(order)!==table||order.day!==day)){
      throw paymentError("Escolha somente pedidos da mesma mesa e do mesmo dia.");
    }
  }
  const lookup=new Map(rows.map(order=>[order.order_key,order]));
  const created_at_utc=new Date().toISOString();
  const group={id,created_at_utc,payment_method,fiscal_requested,fiscal_data,amount_cents:0,orders:[],billing:billing?{company_key:billing.company.company_key,company_name:billing.company.name,company_cnpj:billing.company.cnpj,employee_key:billing.employee.employee_key,employee_name:billing.employee.name,employee_code:billing.employee.code,use_discount:billing_use_discount,status:"aberto"}:null};
  const updates=[];
  for(const selection of orders){
    const order=lookup.get(selection.order_key);
    if(billing_requested&&!selection.full)throw paymentError("O faturamento deve quitar o saldo integral do pedido.");
    if (scheduledPixRequired(order) && (!selection.full || !/^pix$/i.test(payment_method))) {
      throw paymentError("Confira e registre o Pix integral para confirmar este agendamento.",409);
    }
    const allocation=paymentAllocation(order,selection,verifiedPerItemPix&&orders.length===1?expected:null);
    let {allocations,lines,amount,extra,paid,status}=allocation;
    let billingAgreement=null;
    if(billing_requested){
      billingAgreement=billingAgreementForOrder(order,billing.company,billing_use_discount);
      amount=billingAgreement.total_cents;
      if(!Number.isSafeInteger(amount)||amount<=0)throw paymentError("O acordo de faturamento resultou em um valor inválido.",409);
      paid=c(order.total_cents);
      status="pago";
      extra=0;
    }
    const sequence=allocations.length+1;
    allocations.push({
      payment_id:"P"+sequence,sequence,group_id:id,created_at_utc:recorded_at_utc,registered_at_utc:created_at_utc,payment_date,payment_method,
      items:lines,amount_cents:amount,extra_cents:extra,billing_discount_cents:billingAgreement?.discount_cents||0,billing_pricing_mode:billingAgreement?.pricing_mode||'none',fiscal_requested,billing_settlement:billing_requested,
      fiscal_status:fiscal_requested?"solicitada":"nao_solicitada",fiscal_data
    });
    const allocationJson=JSON.stringify(allocations);
    if(allocationJson.length>100000)throw paymentError("O histórico de pagamentos do pedido atingiu o limite permitido.",409);
    if(billing_requested){
      updates.push(db.prepare(`UPDATE orders SET payment_allocations_json=?,payment_paid_cents=?,payment_status=?,
        billing_company_key=?,billing_company_name=?,billing_company_cnpj=?,billing_employee_key=?,billing_employee_name=?,billing_employee_code=?,billing_total_cents=?,billing_discount_cents=?,billing_pricing_mode=?,billing_policy_snapshot_json=?,billing_received_cents=0,billing_status='aberto',billing_settled_at_utc=NULL,billing_settled_by=NULL,billing_settlement_note=NULL,
        paid_at_utc=CASE WHEN ?='pago' THEN COALESCE(?,paid_at_utc) ELSE paid_at_utc END,
        updated_at_utc=CURRENT_TIMESTAMP WHERE order_key=?`).bind(allocationJson,paid,status,billing.company.company_key,billing.company.name,billing.company.cnpj,billing.employee.employee_key,billing.employee.name,billing.employee.code,billingAgreement.total_cents,billingAgreement.discount_cents,billingAgreement.pricing_mode,JSON.stringify({company_key:billing.company.company_key,use_discount:billing_use_discount,policy:billingAgreement.policy}),status,recorded_at_utc,order.order_key));
    }else updates.push(db.prepare(PAYMENT_WRITE_SQL).bind(allocationJson,paid,status,status,recorded_at_utc,order.order_key));
    group.amount_cents+=amount;
    group.orders.push({order_key:order.order_key,general_number:order.general_number,destination_details:order.destination_details,amount_cents:amount,extra_cents:extra,discount_cents:billingAgreement?.discount_cents||0,pricing_mode:billingAgreement?.pricing_mode||'none',items:lines});
  }
  if(group.amount_cents!==expected)throw paymentError("O total mudou. Atualize a fila e confira o novo valor antes de confirmar.",409);
  const guard=PAYMENT_ORDER_SNAPSHOT_FIELDS.map(field=>`source.${field} IS json_extract(snapshot.value,'$.${field}')`).join(" AND ");
  const snapshot=JSON.stringify(rows.map(order=>Object.fromEntries(["order_key",...PAYMENT_ORDER_SNAPSHOT_FIELDS].map(field=>[field,order[field]??null]))));
  // A failed snapshot check violates NOT NULL and aborts the entire D1 batch before any order update.
  const insert=db.prepare(`INSERT INTO cash_payment_groups(group_id,request_json,group_json)
    VALUES (CASE WHEN (SELECT COUNT(*) FROM orders AS source JOIN json_each(?) AS snapshot
      ON source.order_key=json_extract(snapshot.value,'$.order_key') WHERE ${guard})=? THEN ? ELSE NULL END,?,?)`)
    .bind(snapshot,orders.length,id,requestJson,JSON.stringify(group));
  try{
    await db.batch([insert,...updates]);
  }catch(error){
    const existing=await savedPaymentGroup(db,id);
    if(existing)return replay(existing);
    if(String(error?.message||error).includes("NOT NULL constraint failed: cash_payment_groups.group_id")){
      throw paymentError("Um pedido foi alterado enquanto você preparava o pagamento. Atualize a fila e confira a seleção.",409);
    }
    throw error;
  }
  return {group,orders:(await selectPaymentOrders(db,keys)).map(row)};
}
function R(b){let i=b.order_identity||b.order||{},d=t(i.day||b.day||B().day,10),g=Number(i.general_number||b.general_number||0),ot=t(i.origin_type||(b.destination&&b.destination.type)||b.origin_type,30),m=O[ot];if(!d||!g||!m)throw Error("Identificacao do pedido invalida.");let it=normalizeOrderItems(b.items);return{k:key(d,g),d,g,on:Number(i.origin_number||0),ot,oc:t(i.origin_code||m[1],4),ca:t(i.created_at_local||B().time,8),cu:t((b.customer&&b.customer.name)||"Cliente",120)||"Cliente",ph:t((b.customer&&b.customer.phone)||"",80),de:t((b.destination&&b.destination.details)||ot,800),dm:JSON.stringify((b.destination&&b.destination.meta)||{}).slice(0,5000),wj:JSON.stringify(b.weather||{}).slice(0,5000),ij:JSON.stringify(it).slice(0,100000),su:c(b.subtotal_cents),fr:c(b.freight_cents),to:c(b.total_cents),pm:t(b.payment_method||b.paymentMethod||"",120),fq:b.fiscal&&b.fiscal.requested?1:0,fs:b.fiscal&&b.fiscal.requested?"solicitada":"nao_solicitada",fj:JSON.stringify((b.fiscal&&b.fiscal.data)||{}).slice(0,10000)}}
async function I(e,b,id=null,schedule=null){await initDb(e);let r=R(b);if(r.ph)await ensureCustomerSchema(e);const trackingToken=crypto.randomUUID().replace(/-/g,'')+crypto.randomUUID().replace(/-/g,'');const inserted=await e.ORDER_DB.prepare("INSERT OR IGNORE INTO orders(order_key,day,general_number,origin_number,origin_type,origin_code,created_at_local,customer_name,customer_phone,destination_details,destination_meta_json,weather_json,items_json,subtotal_cents,freight_cents,total_cents,payment_method,fiscal_requested,fiscal_status,fiscal_json,production_status,payment_status,delivery_status,pagbank_checkout_id,record_state,scheduled_day,scheduled_time,room_production_release_required,scheduled_pix_required,scheduled_request_id,scheduled_request_hash,tracking_token) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'aguardando','pendente','aguardando',?,'active',?,?,?,?,?,?,?)").bind(r.k,r.d,r.g,r.on,r.ot,r.oc,r.ca,r.cu,r.ph,r.de,r.dm,r.wj,r.ij,r.su,r.fr,r.to,r.pm,r.fq,r.fs,r.fj,id,schedule?.day||null,schedule?.time||null,r.ot==='Quarto'?1:0,schedule?.requestId?1:0,schedule?.requestId||null,schedule?.hash||null,trackingToken).run();if(r.ph&&Number(inserted?.meta?.changes||0)>0){const phoneKey=customerPhoneKey(r.ph);if(phoneKey)await e.ORDER_DB.prepare(`INSERT INTO customer_profiles(phone_key,phone_display,customer_name,first_order_day,last_order_day,first_order_at,last_order_at,orders_count,spent_cents,updated_at_utc) VALUES(?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(phone_key) DO UPDATE SET phone_display=excluded.phone_display,customer_name=CASE WHEN excluded.customer_name<>'' THEN excluded.customer_name ELSE customer_profiles.customer_name END,last_order_day=excluded.last_order_day,last_order_at=excluded.last_order_at,orders_count=customer_profiles.orders_count+1,spent_cents=customer_profiles.spent_cents+excluded.spent_cents,updated_at_utc=CURRENT_TIMESTAMP`).bind(phoneKey,r.ph,r.cu,r.d,r.d,r.d+' '+r.ca,r.d+' '+r.ca,1,Math.max(0,Number(r.to||0))).run()}return r}
async function reactivateCancelledOrder(db,key,body,headers){
  let responsible;
  try{responsible=audit(body);}
  catch(error){return J({ok:false,erro:error.message},400,headers);}
  const old=await db.prepare("SELECT * FROM orders WHERE order_key=?").bind(key).first();
  if(!old)return J({ok:false,erro:"Pedido não encontrado."},404,headers);
  if(old.record_state!=="cancelled")return J({ok:false,erro:"Somente pedido cancelado pode ser reativado aqui."},409,headers);
  const condition="order_key=? AND record_state='cancelled' AND cancelled_at_utc IS ? AND cancelled_by IS ? AND cancel_reason IS ?";
  const state=[key,old.cancelled_at_utc??null,old.cancelled_by??null,old.cancel_reason??null];
  const [,changed]=await db.batch([
    db.prepare("INSERT INTO order_archive(order_key,action,responsible_name,reason,snapshot_json) SELECT order_key,'reactivate',?,?,? FROM orders WHERE "+condition)
      .bind(responsible.n,responsible.r,JSON.stringify(row(old)).slice(0,120000),...state),
    db.prepare("UPDATE orders SET record_state='active',cancelled_at_utc=NULL,cancelled_by=NULL,cancel_reason=NULL,updated_at_utc=CURRENT_TIMESTAMP WHERE "+condition)
      .bind(...state)
  ]);
  if(!changed?.meta?.changes)return J({ok:false,erro:"O pedido foi alterado. Atualize a Operação para conferir."},409,headers);
  const updated=await db.prepare("SELECT * FROM orders WHERE order_key=?").bind(key).first();
  return J({ok:true,order:row(updated)},200,headers);
}

async function arch(e,o,a,n,r){await e.ORDER_DB.prepare("INSERT INTO order_archive(order_key,action,responsible_name,reason,snapshot_json) VALUES(?,?,?,?,?)").bind(o.order_key,a,t(n,120),t(r,1000),JSON.stringify(row(o)).slice(0,120000)).run()}function audit(b){let n=t(b.responsible_name,120).trim(),r=t(b.reason,1000).trim();if(n.length<2)throw Error("Informe o nome do responsavel.");if(r.length<3)throw Error("Informe o motivo.");return{n,r}}
async function ev(e,k,a,f,to){if(f===to)return;await e.ORDER_DB.prepare("INSERT INTO order_events(order_key,event_type,from_status,to_status) VALUES(?,?,?,?)").bind(k,a,String(f||""),String(to||"")).run()}

function wxXmlTag(txt,name){
  let m=String(txt||"").match(new RegExp("<"+name+"[^>]*>([\\s\\S]*?)<\\/"+name+">","i"));
  return m?m[1].replace(/<!\[CDATA\[|\]\]>/g,"").trim():""
}
function wxCondition(code){
  const M={
    ec:"Encoberto com chuvas isoladas",ci:"Chuvas isoladas",c:"Chuva",in:"Instável",
    pp:"Possibilidade de pancadas de chuva",cm:"Chuva pela manhã",cn:"Chuva à noite",
    pt:"Pancadas de chuva à tarde",pm:"Pancadas de chuva pela manhã",np:"Nublado com pancadas de chuva",
    pc:"Pancadas de chuva",pn:"Parcialmente nublado",cv:"Chuvisco",ch:"Chuvoso",
    t:"Tempestade",ps:"Predomínio de sol",e:"Encoberto",n:"Nublado",cl:"Céu claro",
    nv:"Nevoeiro",g:"Geada",ne:"Neve",nd:"Não definido",pnt:"Pancadas de chuva à noite",
    pcm:"Pancadas de chuva pela manhã",pct:"Pancadas de chuva à tarde",pcn:"Pancadas de chuva à noite",
    npt:"Nublado com pancadas de chuva à tarde",npn:"Nublado com pancadas de chuva à noite",
    ncn:"Nublado com chuva à noite",nct:"Nublado com chuva à tarde",ncm:"Nublado com chuva pela manhã",
    npm:"Nublado com pancadas de chuva pela manhã",npp:"Nublado com possibilidade de chuva",
    vn:"Variação de nebulosidade",ct:"Chuva à tarde",ppn:"Possibilidade de pancadas de chuva à noite",
    ppt:"Possibilidade de pancadas de chuva à tarde",ppm:"Possibilidade de pancadas de chuva pela manhã"
  };
  let k=String(code||"").trim().toLowerCase();
  return M[k]||("Condição "+String(code||"não informada").toUpperCase())
}
function wxParseCptec(xml){
  let name=wxXmlTag(xml,"nome"),uf=wxXmlTag(xml,"uf"),updated=wxXmlTag(xml,"atualizacao"),days=[];
  let re=/<previsao>([\s\S]*?)<\/previsao>/gi,m;
  while((m=re.exec(String(xml||"")))&&days.length<7){
    let b=m[1],date=wxXmlTag(b,"dia"),code=wxXmlTag(b,"tempo"),
        max=Number(wxXmlTag(b,"maxima")),min=Number(wxXmlTag(b,"minima")),uv=Number(wxXmlTag(b,"iuv"));
    if(date)days.push({
      date,
      condition_code:code,
      condition:wxCondition(code),
      max_c:Number.isFinite(max)?max:null,
      min_c:Number.isFinite(min)?min:null,
      uv_index:Number.isFinite(uv)?uv:null
    })
  }
  return {name,uf,updated,days}
}

async function initDb(e){
  await T(e);
}
// Insert these helpers before the Worker's default export. Route and schema
// integration are kept in the panel integration instructions.
function deliveryItemQuantity(item) {
  const quantity=Number(item?.quantity);
  return Number.isSafeInteger(quantity)&&quantity>0?quantity:1;
}

function deliveryStatusValue(value) {
  return String(value||"").trim().toLowerCase();
}

function deliveryItemReady(order,item) {
  if(deliveryStatusValue(order.production_status)==="pronto"||deliveryStatusValue(item.production_status)==="pronto")return true;
  if(deliveryStatusValue(order.origin_type)==="balcao"&&parse(order.destination_meta_json)?.from_menu!==true)return true;
  if(typeof item.kitchen_item==="boolean")return !item.kitchen_item;
  const name=String(item.name||"").toLowerCase();
  return ["água","agua","refrigerante","coca","pepsi","guaraná","guarana","suco","sumo","café","cafe","heineken","cerveja","energético","energetico","shake","cocada","pé de moleque","pe de moleque","escova de dente","pasta de dente","carregador","cabo para iphone","cabo para samsung","bala"].some(label=>name.includes(label));
}

function deliveryItemsFromJson(value) {
  const marks=parse(value||"{}");
  return marks&&typeof marks==="object"&&!Array.isArray(marks)?marks:{};
}

async function deliverOrderItems(db,key,body,headers) {
  const index=body?.item_index,units=body?.units;
  const fail=(error,status)=>J({ok:false,erro:error},status,headers);
  if(!Number.isSafeInteger(index)||index<0||!Array.isArray(units)||!units.length||units.length>10000||units.some(unit=>!Number.isSafeInteger(unit)||unit<1)||new Set(units).size!==units.length) {
    return fail("Informe os itens e quantidades a entregar.",400);
  }
  const read=()=>db.prepare("SELECT * FROM orders WHERE order_key=?").bind(key).first();
  const order=await read();
  if(!order)return fail("Pedido não encontrado.",404);
  if(deliveryStatusValue(order.record_state||"active")!=="active")return fail("O pedido deixou de estar ativo.",409);
  if(scheduledPixPending(order))return scheduledPixRequiredResponse(headers);
  const items=parse(order.items_json);
  const item=Array.isArray(items)?items[index]:null;
  if(!item||units.some(unit=>unit>deliveryItemQuantity(item)))return fail("Os itens do pedido mudaram. Atualize a lista.",409);

  const marks=deliveryItemsFromJson(order.delivery_items_json);
  const trackedDelivery=Object.values(marks).some(saved=>Array.isArray(saved)&&saved.length);
  const previous=new Set(Array.isArray(marks[index])?marks[index]:[]);
  const additions=units.filter(unit=>!previous.has(unit));
  if(!additions.length||(deliveryStatusValue(order.delivery_status)==="entregue"&&!trackedDelivery))return J({ok:true,order:row(order)},200,headers);
  if(!deliveryItemReady(order,item))return fail("Aguarde a cozinha liberar o item.",409);

  const allocations=parse(order.payment_allocations_json);
  const paidLines=(Array.isArray(allocations)?allocations:[]).filter(payment=>!payment.complimentary).flatMap(payment=>Array.isArray(payment.items)?payment.items:[]);
  const tracked=paidLines.some(line=>Number(line.quantity)>0);
  const paid=paidLines.filter(line=>Number(line.item_index)===index).reduce((count,line)=>count+Math.max(0,Math.floor(Number(line.quantity)||0)),0);
  if(!scheduledPixRequired(order)&&((deliveryStatusValue(order.payment_status)==="pago"&&!tracked)||additions.some(unit=>unit<=paid))) {
    return fail("Parte do pedido já baixou pelo Caixa. Atualize a lista.",409);
  }
  marks[index]=[...previous,...additions].sort((a,b)=>a-b);
  const delivered=items.every((line,ix)=>new Set((Array.isArray(marks[ix])?marks[ix]:[]).filter(unit=>Number.isSafeInteger(unit)&&unit>=1&&unit<=deliveryItemQuantity(line))).size===deliveryItemQuantity(line));
  const nextStatus=delivered?"entregue":"aguardando";
  const result=await db.prepare(
    "UPDATE orders SET delivery_items_json=?,delivery_status=?,delivered_at_utc=CASE WHEN ?='entregue' THEN COALESCE(delivered_at_utc,CURRENT_TIMESTAMP) ELSE delivered_at_utc END,updated_at_utc=CURRENT_TIMESTAMP " +
    "WHERE order_key=? AND delivery_items_json IS ? AND payment_allocations_json IS ? AND payment_status IS ? AND items_json IS ? AND production_status IS ? AND record_state IS ? AND delivery_status IS ?"
  ).bind(JSON.stringify(marks),nextStatus,nextStatus,key,order.delivery_items_json??null,order.payment_allocations_json??null,order.payment_status??null,order.items_json??null,order.production_status??null,order.record_state??null,order.delivery_status??null).run();
  if(!result.meta?.changes)return fail("O pedido foi atualizado durante a baixa. Confira os itens e tente de novo.",409);
  return J({ok:true,order:row(await read())},200,headers);
}

const CALENDAR_ZONE = 'America/Bahia';
const CALENDAR_DAYS = new Intl.DateTimeFormat('en-CA', {timeZone:CALENDAR_ZONE, year:'numeric', month:'2-digit', day:'2-digit'});
const CALENDAR_HOURS = new Intl.DateTimeFormat('en-GB', {timeZone:CALENDAR_ZONE, hour:'2-digit', minute:'2-digit', hourCycle:'h23'});
const CALENDAR_CLOSED = ['', '', '', ''];
const CALENDAR_WEEK = Array.from({length:7}, (_,day) => day >= 1 && day <= 4 ? ['18:00', '21:30', '', ''] : CALENDAR_CLOSED);
const CALENDAR_MIN_PREP_MINUTES = 30;
const CALENDAR_ROUTES = new Set(['/orders','/order-sequence','/checkout']);

function calendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value+'T00:00:00Z');
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0,10) === value ? date : null;
}

function calendarAddDays(day, amount) {
  const date = calendarDate(day);
  date.setUTCDate(date.getUTCDate()+amount);
  return date.toISOString().slice(0,10);
}

function calendarValidHours(hours) {
  const validTime = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  const validShift = (start,end) => (start === '' && end === '') || (validTime(start) && validTime(end) && start < end);
  return Array.isArray(hours) && hours.length === 4 && validShift(hours[0],hours[1]) && validShift(hours[2],hours[3]) &&
    (!hours[0] || !hours[2] || hours[3] <= hours[0]);
}

function validateCalendar(settings) {
  if (!settings || !Array.isArray(settings.week) || settings.week.length !== 7 || !settings.week.every(calendarValidHours)) return false;
  if (!settings.exceptions || typeof settings.exceptions !== 'object' || Array.isArray(settings.exceptions)) return false;
  const exceptions = Object.entries(settings.exceptions);
  return exceptions.length <= 1500 && exceptions.every(([day,hours]) => calendarDate(day) && calendarValidHours(hours));
}

function getCalendarHours(settings, day) {
  return settings.exceptions[day] || settings.week[calendarDate(day).getUTCDay()];
}

function calendarNotice(settings, tomorrow) {
  const special = settings.exceptions[tomorrow];
  if (!special) return null;
  const regular = settings.week[calendarDate(tomorrow).getUTCDay()];
  const dinnerClosed = regular[0] && !special[0];
  const lunchClosed = regular[2] && !special[2];
  if (!dinnerClosed && !lunchClosed) return null;
  const shift = !special[0] && !special[2] ? 'all' : dinnerClosed ? 'dinner' : 'lunch';
  return {day:tomorrow,shift};
}

function calculateServiceCalendar(settings, now=new Date()) {
  const day = CALENDAR_DAYS.format(now);
  const time = CALENDAR_HOURS.format(now);
  const hours = getCalendarHours(settings,day);
  const open = (hours[0] && time>=hours[0] && time<hours[1]) || (hours[2] && time>=hours[2] && time<hours[3]);
  const tomorrow = calendarAddDays(day,1);
  const candidates = [];
  const startingLater = hours.filter((hour,index)=>index%2===0 && hour>time).sort()[0];
  if (startingLater) candidates.push({day,time:startingLater});
  else {
    if (settings.week.some(schedule=>schedule[0] || schedule[2])) {
      const maximum = Object.keys(settings.exceptions).length+7;
      for (let offset=1;offset<=maximum;offset++) {
        const nextDay = calendarAddDays(day,offset);
        const nextHours = getCalendarHours(settings,nextDay);
        const nextTime = nextHours[2] || nextHours[0];
        if (nextTime) { candidates.push({day:nextDay,time:nextTime}); break; }
      }
    } else {
      const nextDay = Object.keys(settings.exceptions).sort().find(date=>date>day && (settings.exceptions[date][0] || settings.exceptions[date][2]));
      if (nextDay) candidates.push({day:nextDay,time:settings.exceptions[nextDay][2]||settings.exceptions[nextDay][0]});
    }
  }
  return {open:Boolean(open),next_open:candidates[0]||null,notice:calendarNotice(settings,tomorrow),server_now:now.toISOString()};
}

async function calendarStorage(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS service_calendar (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, config_json TEXT NOT NULL)').run();
  return db;
}

async function readCalendar(db) {
  await calendarStorage(db);
  const row = await db.prepare('SELECT revision, config_json FROM service_calendar WHERE id=1').first();
  if (!row) return {week:CALENDAR_WEEK,exceptions:{},revision:0};
  const settings = JSON.parse(row.config_json);
  if (!validateCalendar(settings)) throw Error('O calendário salvo contém horários inválidos.');
  return {...settings,revision:row.revision};
}

async function calendarKeyMatches(secret, provided) {
  if (!provided || provided.length>500) return false;
  const encode = value => new TextEncoder().encode(value);
  const [expected,given] = await Promise.all([secret,provided].map(value=>crypto.subtle.digest('SHA-256',encode(value))));
  const a = new Uint8Array(expected);
  const b = new Uint8Array(given);
  let difference = 0;
  for (let i=0;i<a.length;i++) difference |= a[i]^b[i];
  return difference===0;
}

async function serviceCalendarRoute(request, env, pathname, headers) {
  if (pathname==='/service-calendar' && request.method==='GET') {
    const settings = await readCalendar(env.ORDER_DB);
    return J({ok:true,...calculateServiceCalendar(settings),scheduling_enabled:await scheduledOrdersEnabled(env.ORDER_DB)},200,headers);
  }
  if (pathname==='/service-calendar-settings') {
    if (request.method==='GET') return J({ok:true,settings:await readCalendar(env.ORDER_DB)},200,headers);
    if (request.method!=='PUT') return J({ok:false,erro:'Método indisponível para este endereço.'},405,headers);
    const settings = (await request.json().catch(()=>null))?.settings;
    if (!validateCalendar(settings) || !Number.isSafeInteger(settings.revision) || settings.revision<0) return J({ok:false,erro:'Revise os horários da grade e das datas especiais.'},400,headers);
    const {week,exceptions,revision} = settings;
    const db = await calendarStorage(env.ORDER_DB);
    const config = JSON.stringify({week,exceptions});
    const saved = revision===0
      ? await db.prepare('INSERT OR IGNORE INTO service_calendar(id,revision,config_json) VALUES(1,1,?)').bind(config).run()
      : await db.prepare('UPDATE service_calendar SET revision=revision+1, config_json=? WHERE id=1 AND revision=?').bind(config,revision).run();
    if (!saved.meta?.changes) return J({ok:false,erro:'O calendário foi alterado em outro dispositivo. Atualize a página antes de salvar.'},409,headers);
    return J({ok:true,settings:{week,exceptions,revision:revision+1}},200,headers);
  }
  if (request.method==='POST' && CALENDAR_ROUTES.has(pathname)) {
    const status = calculateServiceCalendar(await readCalendar(env.ORDER_DB));
    if (!status.open) return J({ok:false,code:'SERVICE_CLOSED',erro:'O restaurante está fechado para pedidos neste horário.',...status},409,headers);
  }
  return null;
}

const SEABRA_WHATSAPP_KINDS = ['scheduled', 'production', 'pix', 'ready'];
const SEABRA_PIX_DELAY_SECONDS = 120;

function whatsappConfig(env) {
  const version = env.WA_GRAPH_API_VERSION;
  const numberId = env.WA_PHONE_NUMBER_ID;
  if (!/^v\d+\.\d+$/.test(version || '') || !/^\d+$/.test(numberId || '') || !env.WA_ACCESS_TOKEN) return null;
  return {url:`https://graph.facebook.com/${version}/${numberId}`,token:env.WA_ACCESS_TOKEN};
}

function whatsappOrderRecipient(order) {
  if (!order || !['Mesa','Balcao','Quarto','Retirada'].includes(order.origin_type) || (order.record_state && order.record_state!=='active')) return '';
  if (parse(order.destination_meta_json || '{}')?.whatsapp_status_opt_in !== true) return '';
  const input = String(order.customer_phone || '').trim();
  if (input && !/^[+\d\s().-]+$/.test(input)) return '';
  const digits = input.replace(/\D/g,'');
  if (/^55[1-9]\d\d{8,9}$/.test(digits)) return digits;
  if (/^[1-9]\d\d{8,9}$/.test(digits)) return '55'+digits;
  return '';
}

function whatsappKitchenOrder(order) {
  const items = parse(order.items_json || '[]');
  if (!Array.isArray(items)) return false;
  return items.some(item=>item.kitchen_item===true);
}

function whatsappBalance(order) {
  if (f123CashSettled(order) || /informou pagamento realizado/i.test(order.payment_method || '')) return 0;
  if (parse(order.destination_meta_json || '{}')?.whatsapp_pix_split===true) return 0;
  const total = Number(order.total_cents);
  if (!Number.isSafeInteger(total) || total<=0) return 0;
  return Math.max(0,total-(Number(order.payment_paid_cents)||0));
}

function whatsappEligible(order,kind) {
  if (!whatsappOrderRecipient(order) || (scheduledPixPending(order) && kind!=='pix')) return false;
  if (kind!=='scheduled' && kind!=='pix' && roomReleasePending(order)) return false;
  if (kind==='pix') return whatsappBalance(order)>0;
  if (order.delivery_status==='entregue') return false;
  if (kind==='scheduled') return Boolean(order.scheduled_day) && order.production_status!=='pronto';
  if (kind==='production') return (whatsappKitchenOrder(order) || roomNeedsRelease(order)) && order.production_status!=='pronto' && (!order.scheduled_day || Boolean(order.scheduled_started_at_utc));
  return kind==='ready' && (whatsappKitchenOrder(order) || roomNeedsRelease(order)) && order.production_status==='pronto';
}

async function ensureWhatsappOutbox(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS whatsapp_order_outbox (
      order_key TEXT NOT NULL, kind TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt INTEGER NOT NULL, expires INTEGER NOT NULL, updated INTEGER NOT NULL,
      message_id TEXT, last_result TEXT,
      PRIMARY KEY (order_key,kind))`),
    db.prepare('CREATE INDEX IF NOT EXISTS whatsapp_outbox_due ON whatsapp_order_outbox(state,next_attempt)'),
    db.prepare('CREATE TABLE IF NOT EXISTS whatsapp_pix_payer (order_key TEXT PRIMARY KEY, email TEXT NOT NULL, tax_id TEXT NOT NULL, expires INTEGER NOT NULL)'),
    db.prepare('CREATE TABLE IF NOT EXISTS whatsapp_pix_receipts (message_id TEXT PRIMARY KEY, order_key TEXT NOT NULL, received_at TEXT NOT NULL)'),
    db.prepare('CREATE INDEX IF NOT EXISTS whatsapp_pix_receipts_order ON whatsapp_pix_receipts(order_key,received_at)'),
    db.prepare('CREATE TABLE IF NOT EXISTS whatsapp_order_threads (ref TEXT PRIMARY KEY, order_key TEXT UNIQUE NOT NULL, created_at INTEGER NOT NULL, opened_at INTEGER, valid_until INTEGER)')
  ]);
}

function detachWhatsappPayer(body) {
  const meta = body?.destination?.meta;
  if (!meta || typeof meta!=='object') return null;
  const candidate = {email:String(meta.customer_email||'').trim(),tax_id:String(meta.customer_tax_id||'').replace(/\D/g,'')};
  delete meta.customer_email;
  delete meta.customer_tax_id;
  return meta.whatsapp_status_opt_in===true && meta.whatsapp_pix_split!==true &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate.email) && candidate.email.length<=180 && /^(?:\d{11}|\d{14})$/.test(candidate.tax_id) ? candidate : null;
}

async function addWhatsappEvents(env,order,kinds,origin) {
  const now = Math.floor(Date.now()/1000);
  const eligible = kinds.filter(kind=>whatsappEligible(order,kind));
  if (!eligible.length) return;
  const db = env.ORDER_DB;
  await ensureWhatsappOutbox(db);
  if (!await activeWhatsappWindow(db,order.order_key,now)) return;
  await db.batch(eligible.map(kind=>db.prepare(`INSERT OR IGNORE INTO whatsapp_order_outbox
    (order_key,kind,next_attempt,expires,updated) VALUES(?,?,?,?,?)`).bind(order.order_key,kind,whatsappEventStart(order,kind,now),now+(kind==='pix'?7200:2700),now)));
  for (const kind of eligible) await processWhatsappEvent(env,order.order_key,kind,origin);
}

function deferWhatsappOrder(ctx,env,key,kinds,origin,payer=null) {
  if (!ctx?.waitUntil || !whatsappConfig(env)) return;
  ctx.waitUntil((async()=>{
    if (payer && env.SEABRA_PIX_AUTOMATICO==='pagbank') {
      await ensureWhatsappOutbox(env.ORDER_DB);
      await env.ORDER_DB.prepare('INSERT OR IGNORE INTO whatsapp_pix_payer(order_key,email,tax_id,expires) VALUES(?,?,?,?)')
        .bind(key,payer.email,payer.tax_id,Math.floor(Date.now()/1000)+10800).run();
    }
    const order = await env.ORDER_DB.prepare('SELECT * FROM orders WHERE order_key=?').bind(key).first();
    if (order) await addWhatsappEvents(env,order,kinds,origin);
  })().catch(()=>console.error('Falha ao processar notificação automática do pedido.')));
}

async function whatsappImage(config,bytes) {
  const form = new FormData();
  form.append('messaging_product','whatsapp');
  form.append('type','image/png');
  form.append('file',new Blob([bytes],{type:'image/png'}),'pix-seabra.png');
  const response = await fetch(config.url+'/media',{method:'POST',headers:{Authorization:'Bearer '+config.token},body:form,signal:AbortSignal.timeout(12000)});
  const data = await response.json().catch(()=>null);
  if (!response.ok || !data?.id) throw Error('Falha ao preparar imagem do Pix.');
  return String(data.id);
}

async function processWhatsappEvent(env,key,kind,origin) {
  const config = whatsappConfig(env);
  if (!config || !SEABRA_WHATSAPP_KINDS.includes(kind)) return;
  const db = env.ORDER_DB;
  const now = Math.floor(Date.now()/1000);
  if (!await activeWhatsappWindow(db,key,now)) return;
  const result = await db.prepare(`UPDATE whatsapp_order_outbox SET state='sending',attempts=attempts+1,updated=?
    WHERE order_key=? AND kind=? AND state='pending' AND next_attempt<=? AND expires>?`).bind(now,key,kind,now,now).run();
  if (!result.meta?.changes) return;
  const event = await db.prepare('SELECT attempts,expires FROM whatsapp_order_outbox WHERE order_key=? AND kind=?').bind(key,kind).first();
  const end = async (state,detail,id=null,next=now)=>db.prepare(`UPDATE whatsapp_order_outbox
    SET state=?,last_result=?,message_id=?,next_attempt=?,updated=? WHERE order_key=? AND kind=? AND state='sending'`)
    .bind(state,detail,id,next,Math.floor(Date.now()/1000),key,kind).run();
  const retry = detail => {
    const next = now+Math.min(600,60*2**Math.max(0,event.attempts-1));
    return event.attempts<4 && next<event.expires ? end('pending',detail,null,next) : end('failed',detail);
  };
  const order = await db.prepare('SELECT * FROM orders WHERE order_key=?').bind(key).first();
  if (!whatsappEligible(order,kind)) { await end('skipped','Pedido deixou de atender as condições do aviso.'); return; }
  let serviceMessage;
  try {
    serviceMessage = await whatsappServiceMessage(env,config,order,kind,origin);
  } catch {
    await retry('Não foi possível preparar a mensagem.');
    return;
  }
  const latest = await db.prepare('SELECT * FROM orders WHERE order_key=?').bind(key).first();
  if (!whatsappEligible(latest,kind) || whatsappOrderRecipient(latest)!==whatsappOrderRecipient(order) || (kind==='pix' && whatsappBalance(latest)!==whatsappBalance(order))) {
    if (kind==='pix' && whatsappEligible(latest,kind)) await retry('O saldo mudou antes do envio.');
    else await end('skipped','O pedido mudou antes do envio.');
    return;
  }
  try {
    const response = await fetch(config.url+'/messages',{
      method:'POST',headers:{Authorization:'Bearer '+config.token,'Content-Type':'application/json'},
      body:JSON.stringify({messaging_product:'whatsapp',to:whatsappOrderRecipient(latest),...serviceMessage}),signal:AbortSignal.timeout(12000)
    });
    const data = await response.json().catch(()=>null);
    if (response.ok && data?.messages?.[0]?.id) await end('accepted','Recebido pela Meta para processamento.',String(data.messages[0].id));
    else if (response.status===429) await retry('Limite temporário do WhatsApp.');
    else if (response.status>=500 || response.ok) await end('uncertain','O WhatsApp não confirmou o processamento.');
    else await end('failed','O WhatsApp recusou a mensagem (HTTP '+response.status+').');
  } catch {
    await end('uncertain','A chamada ao WhatsApp terminou sem confirmação.');
  }
}

async function scheduledWhatsappOrders(env) {
  if (!whatsappConfig(env)) return;
  await ensureOrdersSchema(env);
  const db = env.ORDER_DB;
  await ensureWhatsappOutbox(db);
  const now = Math.floor(Date.now()/1000);
  await db.batch([
    db.prepare("UPDATE whatsapp_order_outbox SET state='expired',updated=? WHERE state='pending' AND expires<=?").bind(now,now),
    db.prepare("UPDATE whatsapp_order_outbox SET state='uncertain',updated=? WHERE state='sending' AND updated<?").bind(now,now-300),
    db.prepare('DELETE FROM whatsapp_pix_payer WHERE expires<=?').bind(now)
  ]);
  const origin = env.SEABRA_WORKER_ORIGIN || 'https://pagbanktoken.seabrarestauranteba-27c.workers.dev';
  const pending = await db.prepare("SELECT order_key,kind FROM whatsapp_order_outbox WHERE state='pending' AND next_attempt<=? AND expires>? ORDER BY next_attempt LIMIT 12").bind(now,now).all();
  for (const event of pending.results || []) await processWhatsappEvent(env,event.order_key,event.kind,origin);
  const orders = await db.prepare(`SELECT * FROM orders WHERE origin_type IN ('Mesa','Balcao','Quarto','Retirada') AND record_state='active'
    AND CASE WHEN json_valid(destination_meta_json) THEN json_type(destination_meta_json,'$.whatsapp_status_opt_in')='true' ELSE 0 END
    AND EXISTS (SELECT 1 FROM whatsapp_order_threads WHERE order_key=orders.order_key AND opened_at IS NOT NULL AND valid_until>?)
    AND ((scheduled_pix_required=1 AND paid_at_utc>datetime('now','-30 minutes') AND NOT EXISTS (
          SELECT 1 FROM whatsapp_order_outbox WHERE order_key=orders.order_key AND kind='scheduled'))
      OR (created_at_utc>datetime('now','-30 minutes') AND NOT EXISTS (
          SELECT 1 FROM whatsapp_order_outbox WHERE order_key=orders.order_key AND kind IN ('production','pix')))
      OR (room_production_released_at_utc>datetime('now','-30 minutes') AND NOT EXISTS (
          SELECT 1 FROM whatsapp_order_outbox WHERE order_key=orders.order_key AND kind IN ('production','pix')))
      OR (scheduled_started_at_utc>datetime('now','-30 minutes') AND NOT EXISTS (
          SELECT 1 FROM whatsapp_order_outbox WHERE order_key=orders.order_key AND kind='production'))
      OR (production_status='pronto' AND ready_at_utc>datetime('now','-30 minutes') AND NOT EXISTS (
          SELECT 1 FROM whatsapp_order_outbox WHERE order_key=orders.order_key AND kind='ready')))
    ORDER BY created_at_utc DESC LIMIT 12`).bind(now).all();
  for (const order of orders.results || []) await addWhatsappEvents(env,order,whatsappOrderKinds(order),origin);
}

async function whatsappReceiptAuthentic(secret, received, raw) {
  if (!secret || !/^sha256=[0-9a-f]{64}$/i.test(received||'')) return false;
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const expected=new Uint8Array(await crypto.subtle.sign('HMAC',key,raw));
  let difference=0;
  for (let i=0;i<expected.length;i++) difference|=expected[i]^parseInt(received.slice(7+i*2,9+i*2),16);
  return difference===0;
}

async function whatsappReceiptOrder(db,message) {
  const sender=String(message.from||'').replace(/^\+/,'');
  if (!/^55[1-9]\d\d{8,9}$/.test(sender)) return null;
  const quote=String(message.context?.id||'');
  const scopes=" FROM orders AS orders JOIN whatsapp_order_outbox AS notice ON notice.order_key=orders.order_key WHERE notice.kind='pix' AND notice.state='accepted' AND orders.record_state='active' AND orders.payment_status NOT IN ('pago','gratuito')";
  const quoted = quote ? await db.prepare('SELECT orders.*'+scopes+' AND notice.message_id=?').bind(quote).first() : null;
  if (quote) return quoted && whatsappOrderRecipient(quoted)===sender ? quoted : null;
  const recent=Math.floor(Date.now()/1000)-43200;
  const variants=[sender,sender.slice(2)];
  const expression="replace(replace(replace(replace(replace(replace(orders.customer_phone,'+',''),' ',''),'(',''),')',''),'-',''),'.','')";
  const list=await db.prepare('SELECT orders.*'+scopes+` AND notice.updated>=? AND ${expression} IN (?,?) LIMIT 3`).bind(recent,...variants).all();
  const orders=(list.results||[]).filter(order=>whatsappOrderRecipient(order)===sender);
  return orders.length===1?orders[0]:null;
}

async function whatsappReceiptWebhook(request,env,url,headers,ctx) {
  if (request.method==='GET') {
    const token=url.searchParams.get('hub.verify_token');
    if (url.searchParams.get('hub.mode')!=='subscribe' || !env.WA_WEBHOOK_VERIFY_TOKEN || !await calendarKeyMatches(env.WA_WEBHOOK_VERIFY_TOKEN,token)) {
      return J({ok:false,erro:'Verificação indisponível.'},403,headers);
    }
    return new Response(url.searchParams.get('hub.challenge')||'',{headers:{'Content-Type':'text/plain; charset=UTF-8','Cache-Control':'no-store'}});
  }
  if (request.method!=='POST') return J({ok:false,erro:'Método indisponível.'},405,headers);
  if (!env.WA_APP_SECRET || !env.WA_PHONE_NUMBER_ID) return J({ok:false,erro:'Recepção do WhatsApp indisponível.'},503,headers);
  if (Number(request.headers.get('Content-Length'))>1048576) return J({ok:false,erro:'Notificação muito grande.'},413,headers);
  const raw=await request.arrayBuffer();
  if (raw.byteLength>1048576) return J({ok:false,erro:'Notificação muito grande.'},413,headers);
  if (!await whatsappReceiptAuthentic(env.WA_APP_SECRET,request.headers.get('X-Hub-Signature-256'),raw)) return J({ok:false,erro:'Assinatura não reconhecida.'},403,headers);
  let document;
  try { document=JSON.parse(new TextDecoder().decode(raw)); }
  catch { return J({ok:false,erro:'Notificação inválida.'},400,headers); }
  if (document.object!=='whatsapp_business_account') return J({ok:true},200,headers);
  const notices=(document.entry||[]).flatMap(entry=>(entry.changes||[]).map(change=>change.value)).filter(value=>value?.metadata?.phone_number_id===env.WA_PHONE_NUMBER_ID);
  const messages=notices.flatMap(notice=>notice.messages||[]);
  const receipts=messages.filter(message=>
    typeof message.id==='string' && (/^image\/(jpeg|png|webp)$/i.test(message.image?.mime_type||'') && message.type==='image' ||
    message.type==='document' && message.document?.mime_type==='application/pdf'));
  if (!messages.length) return J({ok:true},200,headers);
  const db=env.ORDER_DB;
  await ensureOrdersSchema(env);
  await ensureWhatsappOutbox(db);
  const opened=await openWhatsappOrderThreads(db,messages);
  for (const key of opened) {
    const order=await db.prepare('SELECT * FROM orders WHERE order_key=?').bind(key).first();
    if (order) deferWhatsappOrder(ctx,env,key,whatsappOrderKinds(order),url.origin);
  }
  for (const message of receipts) {
    const order=await whatsappReceiptOrder(db,message);
    if (!order) continue;
    const sent=Number(message.timestamp)*1000;
    const timestamp=Number.isFinite(sent)&&sent>0&&sent<=Date.now()+60000?new Date(sent):new Date();
    await db.prepare('INSERT OR IGNORE INTO whatsapp_pix_receipts(message_id,order_key,received_at) VALUES(?,?,?)')
      .bind(message.id,order.order_key,timestamp.toISOString()).run();
  }
  return J({ok:true},200,headers);
}

async function staffOrdersWithWhatsappReceipts(env,records) {
  if (!env.WA_APP_SECRET || !records.length) return records;
  const db=env.ORDER_DB;
  await ensureWhatsappOutbox(db);
  const keys=JSON.stringify(records.filter(order=>order.payment_status!=='pago'&&order.record_state==='active').map(order=>order.order_key));
  const stored=await db.prepare(`SELECT order_key,MAX(received_at) received_at FROM whatsapp_pix_receipts
    WHERE order_key IN (SELECT value FROM json_each(?)) GROUP BY order_key`).bind(keys).all();
  const byOrder=new Map((stored.results||[]).map(marker=>[marker.order_key,marker.received_at]));
  return records.map(order=>{
    const received=byOrder.get(order.order_key);
    const allocations=order.payment_allocations || [];
    const anyConfirmedLater=received && allocations.some(payment=>Date.parse(payment.created_at_utc)>=Date.parse(received));
    if (!received || anyConfirmedLater) return order;
    return {...order,pix_receipt_waiting:true,pix_receipt_received_at:received};
  });
}

const seabraPixPublicKeys = new WeakMap();
const seabraPixLifetimeMs = 30 * 60 * 1000;
const seabraPixProviderOrderId = /^ORDE_[A-Z0-9-]{12,80}$/i;
const seabraPixProviderChargeId = /^CHAR_[A-Z0-9-]{12,80}$/i;

function seabraPixError(message, status = 409) {
  return Object.assign(new Error(message), { pixStatus: status });
}

async function seabraPixDb(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS seabra_pix_charges (
      reference TEXT NOT NULL PRIMARY KEY, order_key TEXT NOT NULL, amount_cents INTEGER NOT NULL,
      provider_order TEXT UNIQUE, provider_charge TEXT UNIQUE, copy_code TEXT,
      status TEXT NOT NULL, expires_at TEXT NOT NULL, confirmed_at TEXT, detail TEXT,
      kind TEXT NOT NULL DEFAULT 'full', selection_json TEXT NOT NULL DEFAULT '[]', request_id TEXT
    )`),
    db.prepare(`CREATE INDEX IF NOT EXISTS seabra_pix_open_orders
      ON seabra_pix_charges(order_key,status)`),
    db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS seabra_pix_item_request
      ON seabra_pix_charges(order_key,request_id) WHERE kind='items'`),
  ]);
}

async function seabraPixApi(env, path, options = {}) {
  if (!env.PAGBANK_TOKEN) throw seabraPixError('Configure o token do PagBank para usar Pix automático.', 503);
  let response;
  try {
    response = await fetch(P + path, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
      headers: {
        Authorization: 'Bearer ' + env.PAGBANK_TOKEN,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...options.headers,
      },
    });
  } catch {
    throw seabraPixError('Não foi possível consultar o PagBank. Tente novamente.', 502);
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const error = seabraPixError('O PagBank não concluiu a operação de Pix. Confira a configuração e os dados da cobrança.', 502);
    error.providerStatus = response.status;
    throw error;
  }
  return result;
}

function seabraPixCustomer(order) {
  const meta = typeof order.destination_meta_json === 'string' ? parse(order.destination_meta_json) : order.destination_meta || {};
  const name = String(order.customer_name || '').trim().slice(0, 120);
  const email = String(order.customer_email || meta?.customer_email || meta?.email || '').trim();
  const tax = String(order.customer_tax_id || order.customer_document || meta?.customer_tax_id || meta?.tax_id || meta?.cpf || '').replace(/\D/g, '');
  if (name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^(?:\d{11}|\d{14})$/.test(tax)) {
    throw seabraPixError('Para emitir o Pix automático via PagBank, informe o nome, e-mail e CPF ou CNPJ do pagador.', 422);
  }
  const customer = { name, email, tax_id: tax };
  const phone = String(order.customer_phone || meta?.customer_phone || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (/^\d{10,11}$/.test(phone)) customer.phones = [{ type: phone.length === 11 ? 'MOBILE' : 'HOME', country: '55', area: phone.slice(0, 2), number: phone.slice(2) }];
  return customer;
}

function seabraPixCurrentCharge(db, orderKey, kind, requestId) {
  if (kind === 'items') {
    return db.prepare("SELECT * FROM seabra_pix_charges WHERE order_key=? AND kind='items' AND request_id=?").bind(orderKey, requestId).first();
  }
  return db.prepare("SELECT * FROM seabra_pix_charges WHERE order_key=? AND kind='full' AND status IN ('creating','waiting','review')").bind(orderKey).first();
}

function seabraPixCharge(providerOrder, mapping) {
  if (providerOrder?.id !== mapping.provider_order) return null;
  const charge = providerOrder.charges?.find(entry => entry.id === mapping.provider_charge);
  if (charge?.reference_id !== mapping.reference || charge?.payment_method?.type !== 'PIX') return null;
  return charge;
}

async function seabraPixExpireOldCharges(db, env, orderKey) {
  const { results } = await db.prepare("SELECT * FROM seabra_pix_charges WHERE order_key=? AND status IN ('creating','waiting') AND expires_at<=?")
    .bind(orderKey, new Date().toISOString()).all();
  for (const mapping of results) {
    if (mapping.status === 'waiting') {
      const charge = seabraPixCharge(await seabraPixApi(env, '/orders/' + mapping.provider_order), mapping);
      if (charge?.status === 'PAID') {
        await seabraPixRecordConfirmed(db, mapping, charge);
        continue;
      }
      if (charge?.status !== 'CANCELED' && charge?.status !== 'DECLINED') continue;
    }
    await db.prepare("UPDATE seabra_pix_charges SET status='expired' WHERE reference=? AND status=?")
      .bind(mapping.reference, mapping.status).run();
  }
}

function seabraPixReserve(db, order, kind, selected, selectionJson, requestId, amountCents) {
  const reference = 'SEABRA' + crypto.randomUUID().replace(/-/g, '');
  const expiresAt = new Date(Date.now() + seabraPixLifetimeMs).toISOString();
  const available = kind === 'items' ? paymentAllocation(order, { full: true }).lines : [];
  const requested = selected.map(line => ({ ...line, available: available.find(item => item.item_index === line.item_index)?.quantity || 0 }));
  const orderGuard = PAYMENT_ORDER_SNAPSHOT_FIELDS.map(field => 'o.' + field + ' IS ?').join(' AND ');
  return db.prepare(`INSERT OR IGNORE INTO seabra_pix_charges(reference,order_key,amount_cents,status,expires_at,kind,selection_json,request_id)
    SELECT ?,?,?,'creating',?,?,?,? WHERE EXISTS (SELECT 1 FROM orders o WHERE o.order_key=? AND ${orderGuard})
    AND NOT EXISTS (
      SELECT 1 FROM seabra_pix_charges p WHERE p.order_key=? AND p.status IN ('creating','waiting','review')
      AND (p.kind='full' OR ?='full')
    )
    AND NOT EXISTS (
      SELECT 1 FROM json_each(?) requested
      WHERE json_extract(requested.value,'$.quantity') + COALESCE((
        SELECT SUM(json_extract(reserved.value,'$.quantity'))
        FROM seabra_pix_charges p, json_each(p.selection_json) reserved
        WHERE p.order_key=? AND p.kind='items' AND p.status IN ('creating','waiting','review')
        AND json_extract(reserved.value,'$.item_index')=json_extract(requested.value,'$.item_index')
      ),0) > json_extract(requested.value,'$.available')
    )`).bind(reference, order.order_key, amountCents, expiresAt, kind, selectionJson, requestId, order.order_key,
    ...PAYMENT_ORDER_SNAPSHOT_FIELDS.map(field => order[field] ?? null), order.order_key, kind, JSON.stringify(requested), order.order_key).run();
}

async function seabraBuildDynamicPix(env, order, amountCents, workerOrigin, options = {}) {
  if (scheduledPixRequired(order)) throw seabraPixError('Este agendamento já tem um Pix. Confira o recebimento no Caixa.');
  if (env.SEABRA_PIX_AUTOMATICO !== 'pagbank') return '';
  const db = env.ORDER_DB;
  if (!env.PAGBANK_TOKEN) throw seabraPixError('Configure o token do PagBank para usar Pix automático.', 503);
  const kind = options.kind || 'full';
  if (kind !== 'full' && kind !== 'items') throw seabraPixError('Selecione o tipo de pagamento Pix.');
  const selected = kind === 'items' ? readPaymentSelection([{ order_key: order.order_key, items: options.selection }])[0].items : [];
  const selectionJson = JSON.stringify(selected);
  const requestId = options.idempotencyKey == null ? null : String(options.idempotencyKey);
  if (kind === 'items' && !/^[a-z0-9_-]{16,80}$/i.test(requestId || '')) throw seabraPixError('Identificador da cobrança Pix por itens inválido.', 400);
  const currentAllocation = paymentAllocation(order, kind === 'items' ? { items: selected } : { full: true });
  if (!order.order_key || (order.record_state || 'active') !== 'active' || order.payment_status === 'pago'
      || !Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents !== currentAllocation.amount) {
    throw seabraPixError('Confira o saldo atual do pedido antes de emitir o Pix.');
  }
  const callback = new URL('/pagbank-pix-webhook', workerOrigin);
  if (callback.protocol !== 'https:') throw seabraPixError('O retorno de confirmação do Pix exige HTTPS.', 503);
  await seabraPixDb(db);
  await seabraPixExpireOldCharges(db, env, order.order_key);
  let mapping = await seabraPixCurrentCharge(db, order.order_key, kind, requestId);
  if (mapping?.status === 'review') throw seabraPixError('Este Pix foi sinalizado para conferência no PagBank.');
  if (mapping && (!['waiting','creating'].includes(mapping.status) || Date.parse(mapping.expires_at) <= Date.now())) {
    throw seabraPixError('Este código Pix já encerrou ou aguarda a confirmação final do PagBank. Confira o pedido antes de emitir outro.');
  }
  const sameSelection = row => row?.amount_cents === amountCents && row?.kind === kind && row?.selection_json === selectionJson;
  if (mapping && !sameSelection(mapping)) throw seabraPixError('Este pedido já tem outro código Pix em aberto. Confira essa cobrança no PagBank.');
  if (mapping?.status === 'waiting') return mapping.copy_code;
  const customer = seabraPixCustomer(order);
  if (!mapping) {
    await seabraPixReserve(db, order, kind, selected, selectionJson, requestId, amountCents);
    mapping = await seabraPixCurrentCharge(db, order.order_key, kind, requestId);
    if (!sameSelection(mapping) || !['waiting','creating'].includes(mapping.status)) {
      throw seabraPixError('O pedido ou os itens têm outra cobrança Pix ou mudaram. Atualize a fila antes de emitir.');
    }
    if (mapping.status === 'waiting') return mapping.copy_code;
  }
  let provider;
  try {
    provider = await seabraPixApi(env, '/orders', {
      method: 'POST',
      headers: { 'x-idempotency-key': mapping.reference },
      body: JSON.stringify({
        reference_id: mapping.reference,
        customer,
        items: [{ reference_id: mapping.reference, name: 'Saldo da refeição no Restaurante Seabra', quantity: 1, unit_amount: amountCents }],
        charges: [{
          reference_id: mapping.reference,
          description: 'Restaurante Seabra',
          amount: { currency: 'BRL', value: amountCents },
          payment_method: { type: 'PIX', pix: { expiration_date: mapping.expires_at } },
        }],
        notification_urls: [callback.href],
      }),
    });
  } catch (error) {
    if ([400, 401, 403, 422].includes(error.providerStatus)) {
      await db.prepare("UPDATE seabra_pix_charges SET status='declined' WHERE reference=? AND status='creating'").bind(mapping.reference).run();
    }
    throw error;
  }
  const charge = provider.charges?.find(entry => entry.reference_id === mapping.reference);
  if (charge?.status === 'DECLINED') {
    await db.prepare("UPDATE seabra_pix_charges SET status='declined' WHERE reference=? AND status='creating'").bind(mapping.reference).run();
    throw seabraPixError('O PagBank recusou a geração deste Pix. Confira os dados do pagador.', 502);
  }
  if (!seabraPixProviderOrderId.test(provider.id) || !seabraPixProviderChargeId.test(charge?.id)
      || charge.status !== 'WAITING' || charge.payment_method?.type !== 'PIX'
      || charge.amount?.currency !== 'BRL' || charge.amount?.value !== amountCents
      || typeof charge.qr_code?.text !== 'string' || !charge.qr_code.text.startsWith('000201')) {
    throw seabraPixError('O PagBank ainda não retornou um QR Code Pix válido para esta cobrança.', 502);
  }
  const saved = await db.prepare(`UPDATE seabra_pix_charges SET provider_order=?, provider_charge=?, copy_code=?, status='waiting'
    WHERE reference=? AND status='creating'`).bind(provider.id, charge.id, charge.qr_code.text, mapping.reference).run();
  if (saved.meta?.changes === 1) return charge.qr_code.text;
  const current = await seabraPixCurrentCharge(db, order.order_key, kind, requestId);
  if (current?.status === 'waiting' && current.reference === mapping.reference) return current.copy_code;
  throw seabraPixError('Esta cobrança Pix mudou de estado. Atualize o pedido.');
}

async function seabraPixRecordConfirmed(db, mapping, charge) {
  const date = new Date(charge.paid_at || '');
  if (charge.status !== 'PAID' || charge.amount?.currency !== 'BRL' || charge.amount.value !== mapping.amount_cents
      || charge.amount.summary?.paid !== mapping.amount_cents || charge.amount.summary?.refunded !== 0
      || !Number.isFinite(date.valueOf())) {
    throw seabraPixError('A confirmação de Pix não corresponde à cobrança registrada.');
  }
  const confirmedAt = date.toISOString();
  if (mapping.kind === 'items') {
    await db.prepare("UPDATE seabra_pix_charges SET status='review', confirmed_at=?, detail='Pix por itens confirmado' WHERE reference=? AND status IN ('waiting','expired')")
      .bind(confirmedAt, mapping.reference).run();
    return 'review';
  }
  const read = () => db.prepare('SELECT * FROM orders WHERE order_key=?').bind(mapping.order_key).first();
  const paymentId = 'pix-' + mapping.provider_charge;
  const guard = PAYMENT_ORDER_SNAPSHOT_FIELDS.map(field => field + ' IS ?').join(' AND ');
  for (let attempt = 0; attempt < 3; attempt++) {
    const order = await read();
    const existing = parse(order?.payment_allocations_json || '[]');
    if (Array.isArray(existing) && existing.some(item => item?.payment_id === paymentId)) return 'applied';
    let payment;
    try {
      if (order) payment = paymentAllocation(order, { full: true });
    } catch (error) {
      if (!error.paymentStatus) throw error;
    }
    if (!payment || payment.amount !== mapping.amount_cents || payment.status !== 'pago') {
      await db.prepare("UPDATE seabra_pix_charges SET status='review', confirmed_at=?, detail='Saldo ou situação mudou' WHERE reference=? AND status IN ('waiting','expired')")
        .bind(confirmedAt, mapping.reference).run();
      return 'review';
    }
    const { allocations, lines, amount, extra, paid } = payment;
    allocations.push({
      payment_id: paymentId, sequence: allocations.length + 1, created_at_utc: confirmedAt,
      payment_method: 'Pix', provider: 'PagBank', provider_charge: mapping.provider_charge,
      items: lines, amount_cents: amount, extra_cents: extra,
      fiscal_requested: false, fiscal_status: 'nao_solicitada', fiscal_data: {},
    });
    const history = JSON.stringify(allocations);
    if (history.length > 100000) throw seabraPixError('O histórico deste pedido exige conferência no Caixa.');
    const update = db.prepare(`UPDATE orders SET payment_allocations_json=?, payment_paid_cents=?, payment_status='pago',
      paid_at_utc=?, updated_at_utc=CURRENT_TIMESTAMP WHERE order_key=? AND ` + guard
      + " AND EXISTS (SELECT 1 FROM seabra_pix_charges WHERE reference=? AND status IN ('waiting','expired'))")
      .bind(history, paid, confirmedAt.replace('T', ' ').slice(0, 19), mapping.order_key,
        ...PAYMENT_ORDER_SNAPSHOT_FIELDS.map(field => order[field] ?? null), mapping.reference);
    const updateMapping = db.prepare(`UPDATE seabra_pix_charges SET status='applied', confirmed_at=?
      WHERE reference=? AND status IN ('waiting','expired') AND EXISTS (
        SELECT 1 FROM orders, json_each(orders.payment_allocations_json) AS payments
        WHERE order_key=? AND json_extract(payments.value,'$.payment_id')=?
      )`).bind(confirmedAt, mapping.reference, mapping.order_key, paymentId);
    const [result, saved] = await db.batch([update, updateMapping]);
    if (result.meta?.changes === 1 || saved.meta?.changes === 1) return 'applied';
    const latest = await db.prepare('SELECT status FROM seabra_pix_charges WHERE reference=?').bind(mapping.reference).first();
    if (latest?.status === 'applied' || latest?.status === 'review') return latest.status;
  }
  throw seabraPixError('O pedido mudou durante a baixa Pix. O PagBank pode repetir a notificação.', 503);
}

function seabraPixBytes(base64) {
  return Uint8Array.from(atob(base64), character => character.charCodeAt(0));
}

function seabraPixRawSignature(signature) {
  const bytes = seabraPixBytes(signature);
  if (bytes.length === 64) return bytes;
  if (bytes.length < 8 || bytes[0] !== 0x30 || bytes[1] !== bytes.length - 2) return null;
  const output = new Uint8Array(64);
  let offset = 2;
  for (const target of [0, 32]) {
    if (bytes[offset++] !== 0x02) return null;
    const size = bytes[offset++];
    if (!size || size > 33 || offset + size > bytes.length || (size === 33 && bytes[offset] !== 0)) return null;
    const len = Math.min(size, 32);
    output.set(bytes.subarray(offset + size - len, offset + size), target + 32 - len);
    offset += size;
  }
  return offset === bytes.length ? output : null;
}

async function seabraPixPublicKey(env, refresh = false) {
  const cached = seabraPixPublicKeys.get(env.ORDER_DB);
  if (!refresh && cached && cached.expires > Date.now()) return cached.key;
  const published = await seabraPixApi(env, '/public-keys?type=webhook');
  const base64 = published.public_key;
  if (typeof base64 !== 'string' || base64.length > 512) throw seabraPixError('Chave pública do PagBank indisponível.', 503);
  const key = await crypto.subtle.importKey('spki', seabraPixBytes(base64), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  seabraPixPublicKeys.set(env.ORDER_DB, { key, expires: Date.now() + 15 * 60 * 1000 });
  return key;
}

async function seabraPixAuthentic(env, headers, raw) {
  const modern = headers.get('x-payload-signature');
  if (modern) {
    const signatures = modern.split(',').slice(0, 4).map(signature => {
      try { return seabraPixRawSignature(signature.trim()); } catch { return null; }
    }).filter(Boolean);
    if (!signatures.length) return false;
    async function matches(key) {
      for (const signature of signatures) {
        if (await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, raw)) return true;
      }
      return false;
    }
    if (env.PAGBANK_WEBHOOK_PUBLIC_KEY) {
      const key = await crypto.subtle.importKey('spki', seabraPixBytes(env.PAGBANK_WEBHOOK_PUBLIC_KEY), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      return matches(key);
    }
    const cached = seabraPixPublicKeys.get(env.ORDER_DB);
    if (await matches(await seabraPixPublicKey(env))) return true;
    return Boolean(cached && await matches(await seabraPixPublicKey(env, true)));
  }
  const legacy = headers.get('x-authenticity-token');
  if (!env.PAGBANK_TOKEN || !/^[0-9a-f]{64}$/i.test(legacy || '')) return false;
  const seed = new TextEncoder().encode(env.PAGBANK_TOKEN + '-');
  const payload = new Uint8Array(seed.length + raw.length);
  payload.set(seed);
  payload.set(raw, seed.length);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', payload));
  const expected = legacy.toLowerCase();
  let difference = 0;
  for (let i = 0; i < digest.length; i++) difference |= digest[i] ^ parseInt(expected.slice(i * 2, i * 2 + 2), 16);
  return difference === 0;
}

async function seabraHandlePixWebhook(request, env, headers) {
  if (env.SEABRA_PIX_AUTOMATICO !== 'pagbank') return J({ ok: false, erro: 'Pix automático indisponível.' }, 503, headers);
  try {
    if (Number(request.headers.get('content-length')) > 100000) return J({ ok: false, erro: 'Notificação Pix muito longa.' }, 413, headers);
    const raw = new Uint8Array(await request.arrayBuffer());
    if (raw.length > 100000) return J({ ok: false, erro: 'Notificação Pix muito longa.' }, 413, headers);
    if (!await seabraPixAuthentic(env, request.headers, raw)) {
      return J({ ok: false, erro: 'Assinatura da notificação Pix inválida.' }, 401, headers);
    }
    let event;
    try { event = JSON.parse(new TextDecoder().decode(raw)); } catch { event = null; }
    if (!event || !seabraPixProviderOrderId.test(event.id)) return J({ ok: false, erro: 'Notificação Pix inválida.' }, 400, headers);
    const db = env.ORDER_DB;
    await seabraPixDb(db);
    const mapping = await db.prepare('SELECT * FROM seabra_pix_charges WHERE provider_order=?').bind(event.id).first();
    if (!mapping || mapping.status === 'applied' || mapping.status === 'review') return J({ ok: true, recebido: true }, 200, headers);
    // The webhook is a signal. Only a fresh, authenticated provider response authorizes a write.
    const providerOrder = await seabraPixApi(env, '/orders/' + mapping.provider_order);
    const charge = seabraPixCharge(providerOrder, mapping);
    if (charge?.status !== 'PAID') return J({ ok: true, recebido: true }, 200, headers);
    const status = await seabraPixRecordConfirmed(db, mapping, charge);
    return J({ ok: true, recebido: true, status }, 200, headers);
  } catch (error) {
    return J({ ok: false, erro: error.pixStatus ? error.message : 'Falha temporária ao confirmar o Pix.' }, error.pixStatus || 503, headers);
  }
}

async function staffOrdersWithPixReview(env,records) {
  if (env.SEABRA_PIX_AUTOMATICO!=='pagbank' || !records.length) return records.map(row);
  await seabraPixDb(env.ORDER_DB);
  const reviews = await env.ORDER_DB.prepare(`SELECT order_key, COUNT(*) count FROM seabra_pix_charges
    WHERE kind='items' AND status='review' GROUP BY order_key`).all();
  const byOrder = new Map((reviews.results||[]).map(entry=>[entry.order_key,entry.count]));
  return records.map(order=>({...row(order),pix_items_to_review:byOrder.get(order.order_key)||0}));
}

async function seabraStaffPixRoute(request,env,url,headers) {
  const route = url.pathname.match(/^\/staff-orders\/([^/]+)\/(pix-items|pix-items-review)$/);
  if (!route) return null;
  if (env.SEABRA_PIX_AUTOMATICO!=='pagbank' || !env.PAGBANK_TOKEN) return J({ok:false,erro:'A confirmação automática do Pix está indisponível.'},503,headers);
  const secret = env.PIX_CASH_KEY;
  if (typeof secret!=='string' || secret.length<24) return J({ok:false,erro:'Configure a chave do Pix no Caixa no Worker.'},503,headers);
  if (!await calendarKeyMatches(secret,request.headers.get('X-Pix-Cash-Key'))) return J({ok:false,erro:'Chave do Pix no Caixa inválida.'},403,headers);
  const key = decodeURIComponent(route[1]);
  const db = env.ORDER_DB;
  await seabraPixDb(db);
  const reply = (body,status=200)=>J(body,status,headers);
  try {
    if (route[2]==='pix-items-review' && request.method==='GET') {
      const result = await db.prepare(`SELECT reference id, amount_cents, selection_json, confirmed_at FROM seabra_pix_charges
        WHERE order_key=? AND kind='items' AND status='review' ORDER BY confirmed_at`).bind(key).all();
      return reply({ok:true,charges:(result.results||[]).map(({selection_json,...record})=>({...record,items:parse(selection_json)}))});
    }
    if (request.method!=='POST') return reply({ok:false,erro:'Método indisponível para este endereço.'},405);
    const body = await request.json().catch(()=>null);
    if (!body) return reply({ok:false,erro:'Dados de pagamento inválidos.'},400);
    if (route[2]==='pix-items-review') {
      const charge = await db.prepare(`SELECT * FROM seabra_pix_charges WHERE reference=? AND order_key=?
        AND kind='items' AND status IN ('review','applied')`).bind(String(body.id||''),key).first();
      if (!charge?.confirmed_at) return reply({ok:false,erro:'Aguarde a confirmação do banco para conferir este Pix.'},409);
      const result = await createPaymentGroup(db,{
        request_id:'pix-review-'+charge.reference,
        orders:[{order_key:key,items:parse(charge.selection_json)}],
        expected_amount_cents:charge.amount_cents,
        payment_method:'Pix',fiscal_requested:false
      },true);
      await db.prepare("UPDATE seabra_pix_charges SET status='applied' WHERE reference=? AND status='review'").bind(charge.reference).run();
      return reply({ok:true,order:result.orders[0],payment_group:result.group});
    }
    const order = await db.prepare('SELECT * FROM orders WHERE order_key=?').bind(key).first();
    if (!order) return reply({ok:false,erro:'Pedido não encontrado.'},404);
    const [selection] = readPaymentSelection([{order_key:key,items:body.items}]);
    const payment = paymentAllocation(order,selection);
    if (payment.amount!==body.expected_amount_cents) return reply({ok:false,erro:'O total selecionado mudou. Atualize o Caixa e confira os itens.'},409);
    const customer = body.customer || {};
    const payer = {...order,customer_name:customer.name,customer_email:customer.email,customer_tax_id:customer.tax_id,customer_phone:''};
    const code = await seabraBuildDynamicPix(env,payer,payment.amount,url.origin,{
      kind:'items',selection:selection.items,idempotencyKey:String(body.request_id||'')
    });
    return reply({ok:true,pix_code:code,amount_cents:payment.amount});
  } catch (error) {
    if (error.pixStatus || error.paymentStatus) return reply({ok:false,erro:error.message},error.pixStatus || error.paymentStatus);
    return reply({ok:false,erro:'Não foi possível processar o Pix no Caixa. Tente novamente.'},503);
  }
}

const PIX_KEY='06811322560';
const PIX_MERCHANT_NAME='SEABRA RESTAURANTE';
const PIX_MERCHANT_CITY='FEIRA SANTANA';
function pixTLV(id,value){
  value=String(value);
  return id+String(value.length).padStart(2,'0')+value;
}
function pixNormalize(value,max){
  return String(value||'')
    .normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    .replace(/[^A-Za-z0-9 .-]/g,'')
    .toUpperCase().trim().slice(0,max);
}
function pixCRC16(payload){
  let crc=0xFFFF;
  for(let i=0;i<payload.length;i++){
    crc^=payload.charCodeAt(i)<<8;
    for(let j=0;j<8;j++) crc=(crc&0x8000)?((crc<<1)^0x1021):(crc<<1);
    crc&=0xFFFF;
  }
  return crc.toString(16).toUpperCase().padStart(4,'0');
}
function generatePixPayload(amount){
  const merchantAccount=pixTLV('00','BR.GOV.BCB.PIX')+pixTLV('01',PIX_KEY);
  const additional=pixTLV('05','***');
  let payload='';
  payload+=pixTLV('00','01');
  payload+=pixTLV('26',merchantAccount);
  payload+=pixTLV('52','0000');
  payload+=pixTLV('53','986');
  payload+=pixTLV('54',Number(amount).toFixed(2));
  payload+=pixTLV('58','BR');
  payload+=pixTLV('59',pixNormalize(PIX_MERCHANT_NAME,25));
  payload+=pixTLV('60',pixNormalize(PIX_MERCHANT_CITY,15));
  payload+=pixTLV('62',additional);
  payload+='6304';
  return payload+pixCRC16(payload);
}

// QR Code generator by Project Nayuki, vendored from its official JavaScript
// distribution. The original copyright and MIT license are included below.
// https://www.nayuki.io/page/qr-code-generator-library
const seabraPixQrMatrix = (() => {
/*
 * QR Code generator library (compiled from TypeScript)
 *
 * Copyright (c) Project Nayuki. (MIT License)
 * https://www.nayuki.io/page/qr-code-generator-library
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of
 * this software and associated documentation files (the "Software"), to deal in
 * the Software without restriction, including without limitation the rights to
 * use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
 * the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 * - The above copyright notice and this permission notice shall be included in
 *   all copies or substantial portions of the Software.
 * - The Software is provided "as is", without warranty of any kind, express or
 *   implied, including but not limited to the warranties of merchantability,
 *   fitness for a particular purpose and noninfringement. In no event shall the
 *   authors or copyright holders be liable for any claim, damages or other
 *   liability, whether in an action of contract, tort or otherwise, arising from,
 *   out of or in connection with the Software or the use or other dealings in the
 *   Software.
 */
"use strict";
var qrcodegen;
(function (qrcodegen) {
    /*---- QR Code symbol class ----*/
    /*
     * A QR Code symbol, which is a type of two-dimension barcode.
     * Invented by Denso Wave and described in the ISO/IEC 18004 standard.
     * Instances of this class represent an immutable square grid of dark and light cells.
     * The class provides static factory functions to create a QR Code from text or binary data.
     * The class covers the QR Code Model 2 specification, supporting all versions (sizes)
     * from 1 to 40, all 4 error correction levels, and 4 character encoding modes.
     *
     * Ways to create a QR Code object:
     * - High level: Take the payload data and call QrCode.encodeText() or QrCode.encodeBinary().
     * - Mid level: Custom-make the list of segments and call QrCode.encodeSegments().
     * - Low level: Custom-make the array of data codeword bytes (including
     *   segment headers and final padding, excluding error correction codewords),
     *   supply the appropriate version number, and call the QrCode() constructor.
     * (Note that all ways require supplying the desired error correction level.)
     */
    class QrCode {
        /*-- Constructor (low level) and fields --*/
        // Creates a new QR Code with the given version number,
        // error correction level, data codeword bytes, and mask number.
        // This is a low-level API that most users should not use directly.
        // A mid-level API is the encodeSegments() function.
        constructor(
        // The version number of this QR Code, which is between 1 and 40 (inclusive).
        // This determines the size of this barcode.
        version, 
        // The error correction level used in this QR Code.
        errorCorrectionLevel, dataCodewords, msk) {
            this.version = version;
            this.errorCorrectionLevel = errorCorrectionLevel;
            // The modules of this QR Code (false = light, true = dark).
            // Immutable after constructor finishes. Accessed through getModule().
            this.modules = [];
            // Indicates function modules that are not subjected to masking. Discarded when constructor finishes.
            this.isFunction = [];
            // Check scalar arguments
            if (version < QrCode.MIN_VERSION || version > QrCode.MAX_VERSION)
                throw new RangeError("Version value out of range");
            if (msk < -1 || msk > 7)
                throw new RangeError("Mask value out of range");
            this.size = version * 4 + 17;
            // Initialize both grids to be size*size arrays of Boolean false
            let row = [];
            for (let i = 0; i < this.size; i++)
                row.push(false);
            for (let i = 0; i < this.size; i++) {
                this.modules.push(row.slice()); // Initially all light
                this.isFunction.push(row.slice());
            }
            // Compute ECC, draw modules
            this.drawFunctionPatterns();
            const allCodewords = this.addEccAndInterleave(dataCodewords);
            this.drawCodewords(allCodewords);
            // Do masking
            if (msk == -1) { // Automatically choose best mask
                let minPenalty = 1000000000;
                for (let i = 0; i < 8; i++) {
                    this.applyMask(i);
                    this.drawFormatBits(i);
                    const penalty = this.getPenaltyScore();
                    if (penalty < minPenalty) {
                        msk = i;
                        minPenalty = penalty;
                    }
                    this.applyMask(i); // Undoes the mask due to XOR
                }
            }
            assert(0 <= msk && msk <= 7);
            this.mask = msk;
            this.applyMask(msk); // Apply the final choice of mask
            this.drawFormatBits(msk); // Overwrite old format bits
            this.isFunction = [];
        }
        /*-- Static factory functions (high level) --*/
        // Returns a QR Code representing the given Unicode text string at the given error correction level.
        // As a conservative upper bound, this function is guaranteed to succeed for strings that have 738 or fewer
        // Unicode code points (not UTF-16 code units) if the low error correction level is used. The smallest possible
        // QR Code version is automatically chosen for the output. The ECC level of the result may be higher than the
        // ecl argument if it can be done without increasing the version.
        static encodeText(text, ecl) {
            const segs = qrcodegen.QrSegment.makeSegments(text);
            return QrCode.encodeSegments(segs, ecl);
        }
        // Returns a QR Code representing the given binary data at the given error correction level.
        // This function always encodes using the binary segment mode, not any text mode. The maximum number of
        // bytes allowed is 2953. The smallest possible QR Code version is automatically chosen for the output.
        // The ECC level of the result may be higher than the ecl argument if it can be done without increasing the version.
        static encodeBinary(data, ecl) {
            const seg = qrcodegen.QrSegment.makeBytes(data);
            return QrCode.encodeSegments([seg], ecl);
        }
        /*-- Static factory functions (mid level) --*/
        // Returns a QR Code representing the given segments with the given encoding parameters.
        // The smallest possible QR Code version within the given range is automatically
        // chosen for the output. Iff boostEcl is true, then the ECC level of the result
        // may be higher than the ecl argument if it can be done without increasing the
        // version. The mask number is either between 0 to 7 (inclusive) to force that
        // mask, or -1 to automatically choose an appropriate mask (which may be slow).
        // This function allows the user to create a custom sequence of segments that switches
        // between modes (such as alphanumeric and byte) to encode text in less space.
        // This is a mid-level API; the high-level API is encodeText() and encodeBinary().
        static encodeSegments(segs, ecl, minVersion = 1, maxVersion = 40, mask = -1, boostEcl = true) {
            if (!(QrCode.MIN_VERSION <= minVersion && minVersion <= maxVersion && maxVersion <= QrCode.MAX_VERSION)
                || mask < -1 || mask > 7)
                throw new RangeError("Invalid value");
            // Find the minimal version number to use
            let version;
            let dataUsedBits;
            for (version = minVersion;; version++) {
                const dataCapacityBits = QrCode.getNumDataCodewords(version, ecl) * 8; // Number of data bits available
                const usedBits = QrSegment.getTotalBits(segs, version);
                if (usedBits <= dataCapacityBits) {
                    dataUsedBits = usedBits;
                    break; // This version number is found to be suitable
                }
                if (version >= maxVersion) // All versions in the range could not fit the given data
                    throw new RangeError("Data too long");
            }
            // Increase the error correction level while the data still fits in the current version number
            for (const newEcl of [QrCode.Ecc.MEDIUM, QrCode.Ecc.QUARTILE, QrCode.Ecc.HIGH]) { // From low to high
                if (boostEcl && dataUsedBits <= QrCode.getNumDataCodewords(version, newEcl) * 8)
                    ecl = newEcl;
            }
            // Concatenate all segments to create the data bit string
            let bb = [];
            for (const seg of segs) {
                appendBits(seg.mode.modeBits, 4, bb);
                appendBits(seg.numChars, seg.mode.numCharCountBits(version), bb);
                for (const b of seg.getData())
                    bb.push(b);
            }
            assert(bb.length == dataUsedBits);
            // Add terminator and pad up to a byte if applicable
            const dataCapacityBits = QrCode.getNumDataCodewords(version, ecl) * 8;
            assert(bb.length <= dataCapacityBits);
            appendBits(0, Math.min(4, dataCapacityBits - bb.length), bb);
            appendBits(0, (8 - bb.length % 8) % 8, bb);
            assert(bb.length % 8 == 0);
            // Pad with alternating bytes until data capacity is reached
            for (let padByte = 0xEC; bb.length < dataCapacityBits; padByte ^= 0xEC ^ 0x11)
                appendBits(padByte, 8, bb);
            // Pack bits into bytes in big endian
            let dataCodewords = [];
            while (dataCodewords.length * 8 < bb.length)
                dataCodewords.push(0);
            bb.forEach((b, i) => dataCodewords[i >>> 3] |= b << (7 - (i & 7)));
            // Create the QR Code object
            return new QrCode(version, ecl, dataCodewords, mask);
        }
        /*-- Accessor methods --*/
        // Returns the color of the module (pixel) at the given coordinates, which is false
        // for light or true for dark. The top left corner has the coordinates (x=0, y=0).
        // If the given coordinates are out of bounds, then false (light) is returned.
        getModule(x, y) {
            return 0 <= x && x < this.size && 0 <= y && y < this.size && this.modules[y][x];
        }
        /*-- Private helper methods for constructor: Drawing function modules --*/
        // Reads this object's version field, and draws and marks all function modules.
        drawFunctionPatterns() {
            // Draw horizontal and vertical timing patterns
            for (let i = 0; i < this.size; i++) {
                this.setFunctionModule(6, i, i % 2 == 0);
                this.setFunctionModule(i, 6, i % 2 == 0);
            }
            // Draw 3 finder patterns (all corners except bottom right; overwrites some timing modules)
            this.drawFinderPattern(3, 3);
            this.drawFinderPattern(this.size - 4, 3);
            this.drawFinderPattern(3, this.size - 4);
            // Draw numerous alignment patterns
            const alignPatPos = this.getAlignmentPatternPositions();
            const numAlign = alignPatPos.length;
            for (let i = 0; i < numAlign; i++) {
                for (let j = 0; j < numAlign; j++) {
                    // Don't draw on the three finder corners
                    if (!(i == 0 && j == 0 || i == 0 && j == numAlign - 1 || i == numAlign - 1 && j == 0))
                        this.drawAlignmentPattern(alignPatPos[i], alignPatPos[j]);
                }
            }
            // Draw configuration data
            this.drawFormatBits(0); // Dummy mask value; overwritten later in the constructor
            this.drawVersion();
        }
        // Draws two copies of the format bits (with its own error correction code)
        // based on the given mask and this object's error correction level field.
        drawFormatBits(mask) {
            // Calculate error correction code and pack bits
            const data = this.errorCorrectionLevel.formatBits << 3 | mask; // errCorrLvl is uint2, mask is uint3
            let rem = data;
            for (let i = 0; i < 10; i++)
                rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
            const bits = (data << 10 | rem) ^ 0x5412; // uint15
            assert(bits >>> 15 == 0);
            // Draw first copy
            for (let i = 0; i <= 5; i++)
                this.setFunctionModule(8, i, getBit(bits, i));
            this.setFunctionModule(8, 7, getBit(bits, 6));
            this.setFunctionModule(8, 8, getBit(bits, 7));
            this.setFunctionModule(7, 8, getBit(bits, 8));
            for (let i = 9; i < 15; i++)
                this.setFunctionModule(14 - i, 8, getBit(bits, i));
            // Draw second copy
            for (let i = 0; i < 8; i++)
                this.setFunctionModule(this.size - 1 - i, 8, getBit(bits, i));
            for (let i = 8; i < 15; i++)
                this.setFunctionModule(8, this.size - 15 + i, getBit(bits, i));
            this.setFunctionModule(8, this.size - 8, true); // Always dark
        }
        // Draws two copies of the version bits (with its own error correction code),
        // based on this object's version field, iff 7 <= version <= 40.
        drawVersion() {
            if (this.version < 7)
                return;
            // Calculate error correction code and pack bits
            let rem = this.version; // version is uint6, in the range [7, 40]
            for (let i = 0; i < 12; i++)
                rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
            const bits = this.version << 12 | rem; // uint18
            assert(bits >>> 18 == 0);
            // Draw two copies
            for (let i = 0; i < 18; i++) {
                const color = getBit(bits, i);
                const a = this.size - 11 + i % 3;
                const b = Math.floor(i / 3);
                this.setFunctionModule(a, b, color);
                this.setFunctionModule(b, a, color);
            }
        }
        // Draws a 9*9 finder pattern including the border separator,
        // with the center module at (x, y). Modules can be out of bounds.
        drawFinderPattern(x, y) {
            for (let dy = -4; dy <= 4; dy++) {
                for (let dx = -4; dx <= 4; dx++) {
                    const dist = Math.max(Math.abs(dx), Math.abs(dy)); // Chebyshev/infinity norm
                    const xx = x + dx;
                    const yy = y + dy;
                    if (0 <= xx && xx < this.size && 0 <= yy && yy < this.size)
                        this.setFunctionModule(xx, yy, dist != 2 && dist != 4);
                }
            }
        }
        // Draws a 5*5 alignment pattern, with the center module
        // at (x, y). All modules must be in bounds.
        drawAlignmentPattern(x, y) {
            for (let dy = -2; dy <= 2; dy++) {
                for (let dx = -2; dx <= 2; dx++)
                    this.setFunctionModule(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) != 1);
            }
        }
        // Sets the color of a module and marks it as a function module.
        // Only used by the constructor. Coordinates must be in bounds.
        setFunctionModule(x, y, isDark) {
            this.modules[y][x] = isDark;
            this.isFunction[y][x] = true;
        }
        /*-- Private helper methods for constructor: Codewords and masking --*/
        // Returns a new byte string representing the given data with the appropriate error correction
        // codewords appended to it, based on this object's version and error correction level.
        addEccAndInterleave(data) {
            const ver = this.version;
            const ecl = this.errorCorrectionLevel;
            if (data.length != QrCode.getNumDataCodewords(ver, ecl))
                throw new RangeError("Invalid argument");
            // Calculate parameter numbers
            const numBlocks = QrCode.NUM_ERROR_CORRECTION_BLOCKS[ecl.ordinal][ver];
            const blockEccLen = QrCode.ECC_CODEWORDS_PER_BLOCK[ecl.ordinal][ver];
            const rawCodewords = Math.floor(QrCode.getNumRawDataModules(ver) / 8);
            const numShortBlocks = numBlocks - rawCodewords % numBlocks;
            const shortBlockLen = Math.floor(rawCodewords / numBlocks);
            // Split data into blocks and append ECC to each block
            let blocks = [];
            const rsDiv = QrCode.reedSolomonComputeDivisor(blockEccLen);
            for (let i = 0, k = 0; i < numBlocks; i++) {
                let dat = data.slice(k, k + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
                k += dat.length;
                const ecc = QrCode.reedSolomonComputeRemainder(dat, rsDiv);
                if (i < numShortBlocks)
                    dat.push(0);
                blocks.push(dat.concat(ecc));
            }
            // Interleave (not concatenate) the bytes from every block into a single sequence
            let result = [];
            for (let i = 0; i < blocks[0].length; i++) {
                blocks.forEach((block, j) => {
                    // Skip the padding byte in short blocks
                    if (i != shortBlockLen - blockEccLen || j >= numShortBlocks)
                        result.push(block[i]);
                });
            }
            assert(result.length == rawCodewords);
            return result;
        }
        // Draws the given sequence of 8-bit codewords (data and error correction) onto the entire
        // data area of this QR Code. Function modules need to be marked off before this is called.
        drawCodewords(data) {
            if (data.length != Math.floor(QrCode.getNumRawDataModules(this.version) / 8))
                throw new RangeError("Invalid argument");
            let i = 0; // Bit index into the data
            // Do the funny zigzag scan
            for (let right = this.size - 1; right >= 1; right -= 2) { // Index of right column in each column pair
                if (right == 6)
                    right = 5;
                for (let vert = 0; vert < this.size; vert++) { // Vertical counter
                    for (let j = 0; j < 2; j++) {
                        const x = right - j; // Actual x coordinate
                        const upward = ((right + 1) & 2) == 0;
                        const y = upward ? this.size - 1 - vert : vert; // Actual y coordinate
                        if (!this.isFunction[y][x] && i < data.length * 8) {
                            this.modules[y][x] = getBit(data[i >>> 3], 7 - (i & 7));
                            i++;
                        }
                        // If this QR Code has any remainder bits (0 to 7), they were assigned as
                        // 0/false/light by the constructor and are left unchanged by this method
                    }
                }
            }
            assert(i == data.length * 8);
        }
        // XORs the codeword modules in this QR Code with the given mask pattern.
        // The function modules must be marked and the codeword bits must be drawn
        // before masking. Due to the arithmetic of XOR, calling applyMask() with
        // the same mask value a second time will undo the mask. A final well-formed
        // QR Code needs exactly one (not zero, two, etc.) mask applied.
        applyMask(mask) {
            if (mask < 0 || mask > 7)
                throw new RangeError("Mask value out of range");
            for (let y = 0; y < this.size; y++) {
                for (let x = 0; x < this.size; x++) {
                    let invert;
                    switch (mask) {
                        case 0:
                            invert = (x + y) % 2 == 0;
                            break;
                        case 1:
                            invert = y % 2 == 0;
                            break;
                        case 2:
                            invert = x % 3 == 0;
                            break;
                        case 3:
                            invert = (x + y) % 3 == 0;
                            break;
                        case 4:
                            invert = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 == 0;
                            break;
                        case 5:
                            invert = x * y % 2 + x * y % 3 == 0;
                            break;
                        case 6:
                            invert = (x * y % 2 + x * y % 3) % 2 == 0;
                            break;
                        case 7:
                            invert = ((x + y) % 2 + x * y % 3) % 2 == 0;
                            break;
                        default: throw new Error("Unreachable");
                    }
                    if (!this.isFunction[y][x] && invert)
                        this.modules[y][x] = !this.modules[y][x];
                }
            }
        }
        // Calculates and returns the penalty score based on state of this QR Code's current modules.
        // This is used by the automatic mask choice algorithm to find the mask pattern that yields the lowest score.
        getPenaltyScore() {
            let result = 0;
            // Adjacent modules in row having same color, and finder-like patterns
            for (let y = 0; y < this.size; y++) {
                let runColor = false;
                let runX = 0;
                let runHistory = [0, 0, 0, 0, 0, 0, 0];
                for (let x = 0; x < this.size; x++) {
                    if (this.modules[y][x] == runColor) {
                        runX++;
                        if (runX == 5)
                            result += QrCode.PENALTY_N1;
                        else if (runX > 5)
                            result++;
                    }
                    else {
                        this.finderPenaltyAddHistory(runX, runHistory);
                        if (!runColor)
                            result += this.finderPenaltyCountPatterns(runHistory) * QrCode.PENALTY_N3;
                        runColor = this.modules[y][x];
                        runX = 1;
                    }
                }
                result += this.finderPenaltyTerminateAndCount(runColor, runX, runHistory) * QrCode.PENALTY_N3;
            }
            // Adjacent modules in column having same color, and finder-like patterns
            for (let x = 0; x < this.size; x++) {
                let runColor = false;
                let runY = 0;
                let runHistory = [0, 0, 0, 0, 0, 0, 0];
                for (let y = 0; y < this.size; y++) {
                    if (this.modules[y][x] == runColor) {
                        runY++;
                        if (runY == 5)
                            result += QrCode.PENALTY_N1;
                        else if (runY > 5)
                            result++;
                    }
                    else {
                        this.finderPenaltyAddHistory(runY, runHistory);
                        if (!runColor)
                            result += this.finderPenaltyCountPatterns(runHistory) * QrCode.PENALTY_N3;
                        runColor = this.modules[y][x];
                        runY = 1;
                    }
                }
                result += this.finderPenaltyTerminateAndCount(runColor, runY, runHistory) * QrCode.PENALTY_N3;
            }
            // 2*2 blocks of modules having same color
            for (let y = 0; y < this.size - 1; y++) {
                for (let x = 0; x < this.size - 1; x++) {
                    const color = this.modules[y][x];
                    if (color == this.modules[y][x + 1] &&
                        color == this.modules[y + 1][x] &&
                        color == this.modules[y + 1][x + 1])
                        result += QrCode.PENALTY_N2;
                }
            }
            // Balance of dark and light modules
            let dark = 0;
            for (const row of this.modules)
                dark = row.reduce((sum, color) => sum + (color ? 1 : 0), dark);
            const total = this.size * this.size; // Note that size is odd, so dark/total != 1/2
            // Compute the smallest integer k >= 0 such that (45-5k)% <= dark/total <= (55+5k)%
            const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
            assert(0 <= k && k <= 9);
            result += k * QrCode.PENALTY_N4;
            assert(0 <= result && result <= 2568888); // Non-tight upper bound based on default values of PENALTY_N1, ..., N4
            return result;
        }
        /*-- Private helper functions --*/
        // Returns an ascending list of positions of alignment patterns for this version number.
        // Each position is in the range [0,177), and are used on both the x and y axes.
        // This could be implemented as lookup table of 40 variable-length lists of integers.
        getAlignmentPatternPositions() {
            if (this.version == 1)
                return [];
            else {
                const numAlign = Math.floor(this.version / 7) + 2;
                const step = (this.version == 32) ? 26 :
                    Math.ceil((this.version * 4 + 4) / (numAlign * 2 - 2)) * 2;
                let result = [6];
                for (let pos = this.size - 7; result.length < numAlign; pos -= step)
                    result.splice(1, 0, pos);
                return result;
            }
        }
        // Returns the number of data bits that can be stored in a QR Code of the given version number, after
        // all function modules are excluded. This includes remainder bits, so it might not be a multiple of 8.
        // The result is in the range [208, 29648]. This could be implemented as a 40-entry lookup table.
        static getNumRawDataModules(ver) {
            if (ver < QrCode.MIN_VERSION || ver > QrCode.MAX_VERSION)
                throw new RangeError("Version number out of range");
            let result = (16 * ver + 128) * ver + 64;
            if (ver >= 2) {
                const numAlign = Math.floor(ver / 7) + 2;
                result -= (25 * numAlign - 10) * numAlign - 55;
                if (ver >= 7)
                    result -= 36;
            }
            assert(208 <= result && result <= 29648);
            return result;
        }
        // Returns the number of 8-bit data (i.e. not error correction) codewords contained in any
        // QR Code of the given version number and error correction level, with remainder bits discarded.
        // This stateless pure function could be implemented as a (40*4)-cell lookup table.
        static getNumDataCodewords(ver, ecl) {
            return Math.floor(QrCode.getNumRawDataModules(ver) / 8) -
                QrCode.ECC_CODEWORDS_PER_BLOCK[ecl.ordinal][ver] *
                    QrCode.NUM_ERROR_CORRECTION_BLOCKS[ecl.ordinal][ver];
        }
        // Returns a Reed-Solomon ECC generator polynomial for the given degree. This could be
        // implemented as a lookup table over all possible parameter values, instead of as an algorithm.
        static reedSolomonComputeDivisor(degree) {
            if (degree < 1 || degree > 255)
                throw new RangeError("Degree out of range");
            // Polynomial coefficients are stored from highest to lowest power, excluding the leading term which is always 1.
            // For example the polynomial x^3 + 255x^2 + 8x + 93 is stored as the uint8 array [255, 8, 93].
            let result = [];
            for (let i = 0; i < degree - 1; i++)
                result.push(0);
            result.push(1); // Start off with the monomial x^0
            // Compute the product polynomial (x - r^0) * (x - r^1) * (x - r^2) * ... * (x - r^{degree-1}),
            // and drop the highest monomial term which is always 1x^degree.
            // Note that r = 0x02, which is a generator element of this field GF(2^8/0x11D).
            let root = 1;
            for (let i = 0; i < degree; i++) {
                // Multiply the current product by (x - r^i)
                for (let j = 0; j < result.length; j++) {
                    result[j] = QrCode.reedSolomonMultiply(result[j], root);
                    if (j + 1 < result.length)
                        result[j] ^= result[j + 1];
                }
                root = QrCode.reedSolomonMultiply(root, 0x02);
            }
            return result;
        }
        // Returns the Reed-Solomon error correction codeword for the given data and divisor polynomials.
        static reedSolomonComputeRemainder(data, divisor) {
            let result = divisor.map(_ => 0);
            for (const b of data) { // Polynomial division
                const factor = b ^ result.shift();
                result.push(0);
                divisor.forEach((coef, i) => result[i] ^= QrCode.reedSolomonMultiply(coef, factor));
            }
            return result;
        }
        // Returns the product of the two given field elements modulo GF(2^8/0x11D). The arguments and result
        // are unsigned 8-bit integers. This could be implemented as a lookup table of 256*256 entries of uint8.
        static reedSolomonMultiply(x, y) {
            if (x >>> 8 != 0 || y >>> 8 != 0)
                throw new RangeError("Byte out of range");
            // Russian peasant multiplication
            let z = 0;
            for (let i = 7; i >= 0; i--) {
                z = (z << 1) ^ ((z >>> 7) * 0x11D);
                z ^= ((y >>> i) & 1) * x;
            }
            assert(z >>> 8 == 0);
            return z;
        }
        // Can only be called immediately after a light run is added, and
        // returns either 0, 1, or 2. A helper function for getPenaltyScore().
        finderPenaltyCountPatterns(runHistory) {
            const n = runHistory[1];
            assert(n <= this.size * 3);
            const core = n > 0 && runHistory[2] == n && runHistory[3] == n * 3 && runHistory[4] == n && runHistory[5] == n;
            return (core && runHistory[0] >= n * 4 && runHistory[6] >= n ? 1 : 0)
                + (core && runHistory[6] >= n * 4 && runHistory[0] >= n ? 1 : 0);
        }
        // Must be called at the end of a line (row or column) of modules. A helper function for getPenaltyScore().
        finderPenaltyTerminateAndCount(currentRunColor, currentRunLength, runHistory) {
            if (currentRunColor) { // Terminate dark run
                this.finderPenaltyAddHistory(currentRunLength, runHistory);
                currentRunLength = 0;
            }
            currentRunLength += this.size; // Add light border to final run
            this.finderPenaltyAddHistory(currentRunLength, runHistory);
            return this.finderPenaltyCountPatterns(runHistory);
        }
        // Pushes the given value to the front and drops the last value. A helper function for getPenaltyScore().
        finderPenaltyAddHistory(currentRunLength, runHistory) {
            if (runHistory[0] == 0)
                currentRunLength += this.size; // Add light border to initial run
            runHistory.pop();
            runHistory.unshift(currentRunLength);
        }
    }
    /*-- Constants and tables --*/
    // The minimum version number supported in the QR Code Model 2 standard.
    QrCode.MIN_VERSION = 1;
    // The maximum version number supported in the QR Code Model 2 standard.
    QrCode.MAX_VERSION = 40;
    // For use in getPenaltyScore(), when evaluating which mask is best.
    QrCode.PENALTY_N1 = 3;
    QrCode.PENALTY_N2 = 3;
    QrCode.PENALTY_N3 = 40;
    QrCode.PENALTY_N4 = 10;
    QrCode.ECC_CODEWORDS_PER_BLOCK = [
        // Version: (note that index 0 is for padding, and is set to an illegal value)
        //0,  1,  2,  3,  4,  5,  6,  7,  8,  9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40    Error correction level
        [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
        [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
        [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
        [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30], // High
    ];
    QrCode.NUM_ERROR_CORRECTION_BLOCKS = [
        // Version: (note that index 0 is for padding, and is set to an illegal value)
        //0, 1, 2, 3, 4, 5, 6, 7, 8, 9,10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40    Error correction level
        [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
        [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
        [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
        [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81], // High
    ];
    qrcodegen.QrCode = QrCode;
    // Appends the given number of low-order bits of the given value
    // to the given buffer. Requires 0 <= len <= 31 and 0 <= val < 2^len.
    function appendBits(val, len, bb) {
        if (len < 0 || len > 31 || val >>> len != 0)
            throw new RangeError("Value out of range");
        for (let i = len - 1; i >= 0; i--) // Append bit by bit
            bb.push((val >>> i) & 1);
    }
    // Returns true iff the i'th bit of x is set to 1.
    function getBit(x, i) {
        return ((x >>> i) & 1) != 0;
    }
    // Throws an exception if the given condition is false.
    function assert(cond) {
        if (!cond)
            throw new Error("Assertion error");
    }
    /*---- Data segment class ----*/
    /*
     * A segment of character/binary/control data in a QR Code symbol.
     * Instances of this class are immutable.
     * The mid-level way to create a segment is to take the payload data
     * and call a static factory function such as QrSegment.makeNumeric().
     * The low-level way to create a segment is to custom-make the bit buffer
     * and call the QrSegment() constructor with appropriate values.
     * This segment class imposes no length restrictions, but QR Codes have restrictions.
     * Even in the most favorable conditions, a QR Code can only hold 7089 characters of data.
     * Any segment longer than this is meaningless for the purpose of generating QR Codes.
     */
    class QrSegment {
        /*-- Constructor (low level) and fields --*/
        // Creates a new QR Code segment with the given attributes and data.
        // The character count (numChars) must agree with the mode and the bit buffer length,
        // but the constraint isn't checked. The given bit buffer is cloned and stored.
        constructor(
        // The mode indicator of this segment.
        mode, 
        // The length of this segment's unencoded data. Measured in characters for
        // numeric/alphanumeric/kanji mode, bytes for byte mode, and 0 for ECI mode.
        // Always zero or positive. Not the same as the data's bit length.
        numChars, 
        // The data bits of this segment. Accessed through getData().
        bitData) {
            this.mode = mode;
            this.numChars = numChars;
            this.bitData = bitData;
            if (numChars < 0)
                throw new RangeError("Invalid argument");
            this.bitData = bitData.slice(); // Make defensive copy
        }
        /*-- Static factory functions (mid level) --*/
        // Returns a segment representing the given binary data encoded in
        // byte mode. All input byte arrays are acceptable. Any text string
        // can be converted to UTF-8 bytes and encoded as a byte mode segment.
        static makeBytes(data) {
            let bb = [];
            for (const b of data)
                appendBits(b, 8, bb);
            return new QrSegment(QrSegment.Mode.BYTE, data.length, bb);
        }
        // Returns a segment representing the given string of decimal digits encoded in numeric mode.
        static makeNumeric(digits) {
            if (!QrSegment.isNumeric(digits))
                throw new RangeError("String contains non-numeric characters");
            let bb = [];
            for (let i = 0; i < digits.length;) { // Consume up to 3 digits per iteration
                const n = Math.min(digits.length - i, 3);
                appendBits(parseInt(digits.substring(i, i + n), 10), n * 3 + 1, bb);
                i += n;
            }
            return new QrSegment(QrSegment.Mode.NUMERIC, digits.length, bb);
        }
        // Returns a segment representing the given text string encoded in alphanumeric mode.
        // The characters allowed are: 0 to 9, A to Z (uppercase only), space,
        // dollar, percent, asterisk, plus, hyphen, period, slash, colon.
        static makeAlphanumeric(text) {
            if (!QrSegment.isAlphanumeric(text))
                throw new RangeError("String contains unencodable characters in alphanumeric mode");
            let bb = [];
            let i;
            for (i = 0; i + 2 <= text.length; i += 2) { // Process groups of 2
                let temp = QrSegment.ALPHANUMERIC_CHARSET.indexOf(text.charAt(i)) * 45;
                temp += QrSegment.ALPHANUMERIC_CHARSET.indexOf(text.charAt(i + 1));
                appendBits(temp, 11, bb);
            }
            if (i < text.length) // 1 character remaining
                appendBits(QrSegment.ALPHANUMERIC_CHARSET.indexOf(text.charAt(i)), 6, bb);
            return new QrSegment(QrSegment.Mode.ALPHANUMERIC, text.length, bb);
        }
        // Returns a new mutable list of zero or more segments to represent the given Unicode text string.
        // The result may use various segment modes and switch modes to optimize the length of the bit stream.
        static makeSegments(text) {
            // Select the most efficient segment encoding automatically
            if (text == "")
                return [];
            else if (QrSegment.isNumeric(text))
                return [QrSegment.makeNumeric(text)];
            else if (QrSegment.isAlphanumeric(text))
                return [QrSegment.makeAlphanumeric(text)];
            else
                return [QrSegment.makeBytes(QrSegment.toUtf8ByteArray(text))];
        }
        // Returns a segment representing an Extended Channel Interpretation
        // (ECI) designator with the given assignment value.
        static makeEci(assignVal) {
            let bb = [];
            if (assignVal < 0)
                throw new RangeError("ECI assignment value out of range");
            else if (assignVal < (1 << 7))
                appendBits(assignVal, 8, bb);
            else if (assignVal < (1 << 14)) {
                appendBits(0b10, 2, bb);
                appendBits(assignVal, 14, bb);
            }
            else if (assignVal < 1000000) {
                appendBits(0b110, 3, bb);
                appendBits(assignVal, 21, bb);
            }
            else
                throw new RangeError("ECI assignment value out of range");
            return new QrSegment(QrSegment.Mode.ECI, 0, bb);
        }
        // Tests whether the given string can be encoded as a segment in numeric mode.
        // A string is encodable iff each character is in the range 0 to 9.
        static isNumeric(text) {
            return QrSegment.NUMERIC_REGEX.test(text);
        }
        // Tests whether the given string can be encoded as a segment in alphanumeric mode.
        // A string is encodable iff each character is in the following set: 0 to 9, A to Z
        // (uppercase only), space, dollar, percent, asterisk, plus, hyphen, period, slash, colon.
        static isAlphanumeric(text) {
            return QrSegment.ALPHANUMERIC_REGEX.test(text);
        }
        /*-- Methods --*/
        // Returns a new copy of the data bits of this segment.
        getData() {
            return this.bitData.slice(); // Make defensive copy
        }
        // (Package-private) Calculates and returns the number of bits needed to encode the given segments at
        // the given version. The result is infinity if a segment has too many characters to fit its length field.
        static getTotalBits(segs, version) {
            let result = 0;
            for (const seg of segs) {
                const ccbits = seg.mode.numCharCountBits(version);
                if (seg.numChars >= (1 << ccbits))
                    return Infinity; // The segment's length doesn't fit the field's bit width
                result += 4 + ccbits + seg.bitData.length;
            }
            return result;
        }
        // Returns a new array of bytes representing the given string encoded in UTF-8.
        static toUtf8ByteArray(str) {
            str = encodeURI(str);
            let result = [];
            for (let i = 0; i < str.length; i++) {
                if (str.charAt(i) != "%")
                    result.push(str.charCodeAt(i));
                else {
                    result.push(parseInt(str.substring(i + 1, i + 3), 16));
                    i += 2;
                }
            }
            return result;
        }
    }
    /*-- Constants --*/
    // Describes precisely all strings that are encodable in numeric mode.
    QrSegment.NUMERIC_REGEX = /^[0-9]*$/;
    // Describes precisely all strings that are encodable in alphanumeric mode.
    QrSegment.ALPHANUMERIC_REGEX = /^[A-Z0-9 $%*+.\/:-]*$/;
    // The set of all legal characters in alphanumeric mode,
    // where each character value maps to the index in the string.
    QrSegment.ALPHANUMERIC_CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
    qrcodegen.QrSegment = QrSegment;
})(qrcodegen || (qrcodegen = {}));
/*---- Public helper enumeration ----*/
(function (qrcodegen) {
    var QrCode;
    (function (QrCode) {
        /*
         * The error correction level in a QR Code symbol. Immutable.
         */
        class Ecc {
            /*-- Constructor and fields --*/
            constructor(
            // In the range 0 to 3 (unsigned 2-bit integer).
            ordinal, 
            // (Package-private) In the range 0 to 3 (unsigned 2-bit integer).
            formatBits) {
                this.ordinal = ordinal;
                this.formatBits = formatBits;
            }
        }
        /*-- Constants --*/
        Ecc.LOW = new Ecc(0, 1); // The QR Code can tolerate about  7% erroneous codewords
        Ecc.MEDIUM = new Ecc(1, 0); // The QR Code can tolerate about 15% erroneous codewords
        Ecc.QUARTILE = new Ecc(2, 3); // The QR Code can tolerate about 25% erroneous codewords
        Ecc.HIGH = new Ecc(3, 2); // The QR Code can tolerate about 30% erroneous codewords
        QrCode.Ecc = Ecc;
    })(QrCode = qrcodegen.QrCode || (qrcodegen.QrCode = {}));
})(qrcodegen || (qrcodegen = {}));
/*---- Public helper enumeration ----*/
(function (qrcodegen) {
    var QrSegment;
    (function (QrSegment) {
        /*
         * Describes how a segment's data bits are interpreted. Immutable.
         */
        class Mode {
            /*-- Constructor and fields --*/
            constructor(
            // The mode indicator bits, which is a uint4 value (range 0 to 15).
            modeBits, 
            // Number of character count bits for three different version ranges.
            numBitsCharCount) {
                this.modeBits = modeBits;
                this.numBitsCharCount = numBitsCharCount;
            }
            /*-- Method --*/
            // (Package-private) Returns the bit width of the character count field for a segment in
            // this mode in a QR Code at the given version number. The result is in the range [0, 16].
            numCharCountBits(ver) {
                return this.numBitsCharCount[Math.floor((ver + 7) / 17)];
            }
        }
        /*-- Constants --*/
        Mode.NUMERIC = new Mode(0x1, [10, 12, 14]);
        Mode.ALPHANUMERIC = new Mode(0x2, [9, 11, 13]);
        Mode.BYTE = new Mode(0x4, [8, 16, 16]);
        Mode.KANJI = new Mode(0x8, [8, 10, 12]);
        Mode.ECI = new Mode(0x7, [0, 0, 0]);
        QrSegment.Mode = Mode;
    })(QrSegment = qrcodegen.QrSegment || (qrcodegen.QrSegment = {}));
})(qrcodegen || (qrcodegen = {}));
  return qrcodegen.QrCode;
})();

/**
 * Build a QR PNG for a Pix copia-e-cola payload using only Worker Web APIs.
 * The payload is encoded locally and never included in a network request.
 */
async function seabraPixQrPng(payload) {
  if (typeof payload !== "string" || !payload.length) {
    throw new TypeError("O código Pix precisa conter texto.");
  }

  const qr = seabraPixQrMatrix.encodeText(payload, seabraPixQrMatrix.Ecc.MEDIUM);
  const border = 4;
  const scale = 6;
  const imageSize = (qr.size + border * 2) * scale;
  const rowSize = imageSize + 1;
  const scanlines = new Uint8Array(rowSize * imageSize);
  scanlines.fill(255);
  for (let y = 0; y < imageSize; y++) scanlines[y * rowSize] = 0;

  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (!qr.getModule(x, y)) continue;
      const pixelX = (x + border) * scale;
      const pixelY = (y + border) * scale;
      for (let offset = 0; offset < scale; offset++) {
        const pixel = (pixelY + offset) * rowSize + 1 + pixelX;
        scanlines.fill(0, pixel, pixel + scale);
      }
    }
  }

  const compressed = new Response(scanlines).body.pipeThrough(new CompressionStream("deflate"));
  const imageData = new Uint8Array(await new Response(compressed).arrayBuffer());

  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, imageSize);
  headerView.setUint32(4, imageSize);
  header[8] = 8; // 8-bit grayscale pixels, no interlace.

  function pngChunk(type, data) {
    const bytes = new Uint8Array(data.length + 12);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, data.length);
    bytes.set(new TextEncoder().encode(type), 4);
    bytes.set(data, 8);

    let crc = 0xffffffff;
    for (let index = 4; index < bytes.length - 4; index++) {
      crc ^= bytes[index];
      for (let bit = 0; bit < 8; bit++) {
        crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
      }
    }
    view.setUint32(bytes.length - 4, crc ^ 0xffffffff);
    return bytes;
  }

  const parts = [
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    pngChunk("IHDR", header),
    pngChunk("IDAT", imageData),
    pngChunk("IEND", new Uint8Array()),
  ];
  const png = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
}


const SEABRA_WHATSAPP_WINDOW = 24 * 60 * 60;
const whatsappStartReference = /(?:^|\n)Ref\.?\s+WhatsApp\s*:\s*([a-f0-9]{32})\s*$/i;

function whatsappOrderTime(value) {
  if (!value) return null;
  const text=String(value).trim().replace(' ','T');
  const parsed=Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/i.test(text)?text:text+'Z');
  return Number.isFinite(parsed)?Math.floor(parsed/1000):null;
}

function whatsappEventStart(order,kind,now) {
  if (kind!=='pix') return now;
  const created=whatsappOrderTime(order.created_at_utc)??now;
  return Math.max(now,created+SEABRA_PIX_DELAY_SECONDS);
}

async function createWhatsappOrderThread(env,key) {
  if (!whatsappServiceConfigured(env)) return '';
  try {
    const db=env.ORDER_DB;
    const order=await db.prepare('SELECT * FROM orders WHERE order_key=?').bind(key).first();
    if (!whatsappOrderRecipient(order)) return '';
    await ensureWhatsappOutbox(db);
    const ref=crypto.randomUUID().replace(/-/g,'');
    await db.prepare('INSERT OR IGNORE INTO whatsapp_order_threads (ref,order_key,created_at) VALUES(?,?,?)')
      .bind(ref,key,Math.floor(Date.now()/1000)).run();
    const saved=await db.prepare('SELECT ref FROM whatsapp_order_threads WHERE order_key=?').bind(key).first();
    return saved?.ref||'';
  } catch {
    console.error('Não foi possível gerar a referência de WhatsApp para o pedido.');
    return '';
  }
}

async function activeWhatsappWindow(db,key,now=Math.floor(Date.now()/1000)) {
  const session=await db.prepare('SELECT valid_until FROM whatsapp_order_threads WHERE order_key=? AND opened_at IS NOT NULL').bind(key).first();
  return Boolean(session?.valid_until>now);
}

async function openWhatsappOrderThreads(db,messages) {
  const keys=new Set();
  const now=Math.floor(Date.now()/1000);
  for (const message of messages) {
    if (message.type!=='text') continue;
    const match=whatsappStartReference.exec(String(message.text?.body||''));
    if (!match || !message.id) continue;
    const sender=String(message.from||'').replace(/^\+/,'');
    const sent=Number(message.timestamp);
    if (!/^55[1-9]\d\d{8,9}$/.test(sender) || !Number.isSafeInteger(sent) || sent+SEABRA_WHATSAPP_WINDOW<=now || sent>now+60) continue;
    const ref=match[1].toLowerCase();
    const session=await db.prepare('SELECT order_key,created_at FROM whatsapp_order_threads WHERE ref=?').bind(ref).first();
    if (!session || sent<session.created_at-90) continue;
    const order=await db.prepare('SELECT * FROM orders WHERE order_key=?').bind(session.order_key).first();
    if (whatsappOrderRecipient(order)!==sender) continue;
    await db.prepare(`UPDATE whatsapp_order_threads SET opened_at=COALESCE(opened_at,?),
      valid_until=MAX(COALESCE(valid_until,0),?) WHERE ref=?`)
      .bind(sent,sent+SEABRA_WHATSAPP_WINDOW,ref).run();
    keys.add(session.order_key);
  }
  return [...keys];
}

function whatsappOrderKinds(order) {
  if (order.production_status==='pronto') return ['ready','pix'];
  return order.scheduled_day ? ['scheduled','production','pix'] : ['production','pix'];
}

function whatsappScheduledTime(order) {
  const day=String(order.scheduled_day||'').split('-').reverse().join('/');
  return day+' às '+order.scheduled_time;
}

async function whatsappServiceMessage(env,config,order,kind,origin) {
  const ref='#'+String(order.general_number||'').padStart(3,'0');
  const text=body=>({type:'text',text:{preview_url:false,body}});
  if (kind==='scheduled') {
    const followup=order.scheduled_started_at_utc?'O pedido já está em preparo.':'Avisaremos assim que o preparo começar.';
    return text(`Recebemos seu pedido ${ref} do Restaurante Seabra. Ele estará pronto no horário combinado, em ${whatsappScheduledTime(order)}. ${followup}`);
  }
  if (kind==='production') {
    if (order.scheduled_day) return text(`Seu pedido ${ref} do Restaurante Seabra está em produção. Ele estará pronto no horário combinado, em ${whatsappScheduledTime(order)}.`);
    if (roomNeedsRelease(order)) return text(`Seu pedido ${ref} do Restaurante Seabra está em produção. A previsão de preparo é de 25 a 35 minutos. Avisaremos quando estiver pronto.`);
    return text(`Seu pedido ${ref} do Restaurante Seabra entrou na fila da cozinha. A previsão de preparo é de 25 a 35 minutos. Avisaremos quando estiver pronto.`);
  }
  if (kind==='ready') {
    const next=order.origin_type==='Quarto'?'está indo até você.':'você já pode retirar no restaurante.';
    const action=order.origin_type==='Quarto'?' e '+next:'. '+next[0].toUpperCase()+next.slice(1);
    return text(`Seu pedido ${ref} do Restaurante Seabra está pronto${action} Obrigado pela preferência!`);
  }
  const amount=whatsappBalance(order);
  const value=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(amount/100);
  let code;
  if (env.SEABRA_PIX_AUTOMATICO==='pagbank') {
    const payer=await env.ORDER_DB.prepare('SELECT email,tax_id FROM whatsapp_pix_payer WHERE order_key=?').bind(order.order_key).first();
    code=await seabraBuildDynamicPix(env,{...order,customer_email:payer?.email,customer_tax_id:payer?.tax_id},amount,origin);
  } else code=generatePixPayload(amount/100);
  const image=await whatsappImage(config,await seabraPixQrPng(code));
  let status='Seu pedido está em produção.';
  if (order.production_status==='pronto') status='Seu pedido está pronto.';
  else if (order.scheduled_day && !order.scheduled_started_at_utc) status=`Seu pedido está agendado para ${whatsappScheduledTime(order)}.`;
  const caption=`${status} Segue o Pix para pagar o pedido ${ref} do Restaurante Seabra, no valor de ${value}.\n\nPix Copia e Cola:\n${code}\n\nSe pagar por Pix, apresente o comprovante ao receber o pedido ou envie pelo WhatsApp.\n\nSe preferir outra forma de pagamento, responda se vai pagar no débito, crédito ou dinheiro. Se for em dinheiro, informe: troco para quanto?`;
  if (caption.length>1024) throw Error('A mensagem com o Pix está longa demais.');
  return {type:'image',image:{id:image,caption}};
}

async function ensureScheduling(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS service_scheduling (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0)').run();
}

async function scheduledOrdersEnabled(db) {
  await ensureScheduling(db);
  const row=await db.prepare('SELECT enabled FROM service_scheduling WHERE id=1').first();
  return Number(row?.enabled)===1;
}

function calendarSlots(settings,day,now=new Date()) {
  if (!calendarDate(day)) return [];
  const localDay=CALENDAR_DAYS.format(now);
  if (day<localDay) return [];
  const localTime=CALENDAR_HOURS.format(now);
  const minutes=time=>Number(time.slice(0,2))*60+Number(time.slice(3));
  const minimumToday=minutes(localTime)+CALENDAR_MIN_PREP_MINUTES;
  const clock=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
  const hours=getCalendarHours(settings,day);
  const slots=[];
  for (const [start,end,isDinner] of [[hours[2],hours[3],false],[hours[0],hours[1],true]]) {
    if (!start) continue;
    const first=isDinner?Math.max(minutes(start)+30,18*60+30):minutes(start);
    for (let n=first;n<minutes(end);n+=15) {
      const current=clock(n);
      if (day>localDay || (day===localDay && minutes(current)>=minimumToday)) slots.push(current);
    }
  }
  return slots;
}

async function scheduledSettingsRoute(request,env,url,headers) {
  if (url.pathname==='/service-calendar/slots'&&request.method==='GET') {
    const day=url.searchParams.get('day');
    if (!calendarDate(day)) return J({ok:false,erro:'Selecione uma data válida.'},400,headers);
    const enabled=await scheduledOrdersEnabled(env.ORDER_DB);
    return J({ok:true,enabled,day,slots:enabled?calendarSlots(await readCalendar(env.ORDER_DB),day):[]},200,headers);
  }
  if (url.pathname!=='/scheduled-orders-settings') return null;
  if (request.method==='GET') return J({ok:true,enabled:await scheduledOrdersEnabled(env.ORDER_DB)},200,headers);
  if (request.method!=='PUT') return J({ok:false,erro:'Método indisponível.'},405,headers);
  const body=await request.json().catch(()=>null);
  if (typeof body?.enabled!=='boolean') return J({ok:false,erro:'Informe se o agendamento está ativado.'},400,headers);
  await ensureScheduling(env.ORDER_DB);
  await env.ORDER_DB.prepare('INSERT INTO service_scheduling (id,enabled) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled')
    .bind(Number(body.enabled)).run();
  return J({ok:true,enabled:body.enabled},200,headers);
}

async function assessScheduledOrder(env,body,headers) {
  const settings=await readCalendar(env.ORDER_DB);
  const planned=body?.scheduled_for;
  if (planned==null) {
    const status=calculateServiceCalendar(settings);
    return status.open ? {} : {
      response:J({ok:false,code:'SERVICE_CLOSED',erro:'O restaurante está fechado para pedidos neste horário.',...status},409,headers)
    };
  }
  if (!await scheduledOrdersEnabled(env.ORDER_DB)) {
    return {response:J({ok:false,code:'SCHEDULED_DISABLED',erro:'Pedidos com horário marcado estão desativados.'},409,headers)};
  }
  const {day,time}=planned;
  if (!['Mesa','Balcao','Quarto','Retirada'].includes(body?.destination?.type) || !calendarSlots(settings,day).includes(time)) {
    return {response:J({ok:false,code:'SCHEDULED_UNAVAILABLE',erro:'Escolha uma modalidade e um horário futuro disponível para agendar.'},409,headers)};
  }
  return {schedule:{day,time}};
}

async function startScheduledOrder(request,env,url,headers,ctx) {
  const route=url.pathname.match(/^\/staff-orders\/([^/]+)\/start-scheduled$/);
  if (!route || request.method!=='POST') return null;
  const key=decodeURIComponent(route[1]);
  const db=env.ORDER_DB;
  const waiting=await db.prepare("SELECT * FROM orders WHERE order_key=?").bind(key).first();
  if (scheduledPixPending(waiting)) return scheduledPixRequiredResponse(headers);
  if (roomReleasePending(waiting)) return roomReleaseRequiredResponse(headers);
  await db.prepare(`UPDATE orders SET scheduled_started_at_utc=CURRENT_TIMESTAMP,
      production_started_at_utc=COALESCE(production_started_at_utc,CURRENT_TIMESTAMP),updated_at_utc=CURRENT_TIMESTAMP
    WHERE order_key=? AND scheduled_day IS NOT NULL AND scheduled_started_at_utc IS NULL
      AND record_state='active' AND production_status<>'pronto' AND COALESCE(room_production_release_required,0)=0`).bind(key).run();
  const order=await db.prepare('SELECT * FROM orders WHERE order_key=?').bind(key).first();
  if (!order?.scheduled_day || order.record_state!=='active') return J({ok:false,erro:'Pedido agendado não encontrado.'},404,headers);
  if (roomReleasePending(order)) return roomReleaseRequiredResponse(headers);
  if (!order.scheduled_started_at_utc) return J({ok:false,erro:'Este pedido já foi liberado pela cozinha.'},409,headers);
  if (order.production_status!=='pronto') deferWhatsappOrder(ctx,env,key,['production'],url.origin);
  return J({ok:true,order:row(order)},200,headers);
}

const roomWhatsappFields = `SELECT threads.order_key, threads.valid_until,
  production.state AS production_state, pix.state AS pix_state
  FROM whatsapp_order_threads AS threads
  LEFT JOIN whatsapp_order_outbox AS production ON production.order_key=threads.order_key AND production.kind='production'
  LEFT JOIN whatsapp_order_outbox AS pix ON pix.order_key=threads.order_key AND pix.kind='pix'`;

function roomStatus(value) {
  return String(value || '').trim().toLowerCase();
}

function roomActiveAndOpen(order) {
  return order?.origin_type === 'Quarto' && (!order.record_state || order.record_state === 'active')
    && !order.ready_at_utc && !order.delivered_at_utc
    && roomStatus(order.production_status) !== 'pronto' && roomStatus(order.delivery_status) !== 'entregue';
}

function roomNeedsRelease(order) {
  if (order?.origin_type !== 'Quarto') return false;
  if (Number(order.room_production_release_required) === 1) return true;
  if (!roomActiveAndOpen(order) || order.production_started_at_utc || order.scheduled_started_at_utc || order.ready_at_utc) return false;
  if (!['','aguardando','pendente'].includes(roomStatus(order.production_status))) return false;
  const items = parse(order.items_json || '[]');
  return !Array.isArray(items) || !items.some(item => roomStatus(item?.production_status) === 'pronto');
}

function roomReleasePending(order) {
  return roomActiveAndOpen(order) && roomNeedsRelease(order) && !order.room_production_released_at_utc;
}

function whatsappServiceConfigured(env) {
  return Boolean(whatsappConfig(env) && env.WA_APP_SECRET && env.WA_WEBHOOK_VERIFY_TOKEN);
}

async function withRoomWhatsappStatus(env, records) {
  const rooms = records.filter(order => roomNeedsRelease(order) && order.record_state === 'active');
  if (!rooms.length) return records;
  const configured = whatsappServiceConfigured(env);
  let states = new Map();
  if (configured && rooms.some(whatsappOrderRecipient)) {
    await ensureWhatsappOutbox(env.ORDER_DB);
    const keys = JSON.stringify(rooms.map(order => order.order_key));
    const result = await env.ORDER_DB.prepare(roomWhatsappFields + ' WHERE threads.order_key IN (SELECT value FROM json_each(?))').bind(keys).all();
    states = new Map((result.results || []).map(state => [state.order_key, state]));
  }
  const now = Math.floor(Date.now() / 1000);
  return records.map(order => {
    if (!roomNeedsRelease(order) || order.record_state !== 'active') return order;
    const thread = states.get(order.order_key);
    let status;
    if (!configured) status = 'unconfigured';
    else if (!whatsappOrderRecipient(order)) status = 'not_requested';
    else if (thread?.valid_until && thread.valid_until <= now) status = 'window_expired';
    else if (!thread?.valid_until) status = 'awaiting_customer';
    else if (roomReleasePending(order)) status = 'awaiting_release';
    else status = 'queued';
    return {
      ...order,
      room_whatsapp_status: status,
      room_whatsapp_production_state: thread?.production_state || null,
      room_whatsapp_pix_state: thread?.pix_state || null,
      room_whatsapp_pix_due: whatsappBalance(order) > 0
    };
  });
}

function roomReleaseRequiredResponse(headers) {
  return J({ok:false, code:'ROOM_RELEASE_REQUIRED', erro:'Use Liberar para produção neste pedido de quarto.'},409,headers);
}

async function releaseRoomProduction(request, env, url, headers, ctx) {
  const route = url.pathname.match(/^\/staff-orders\/([^/]+)\/release-room-production$/);
  if (!route || request.method !== 'POST') return null;
  const key = decodeURIComponent(route[1]);
  const db = env.ORDER_DB;
  const lookup = db.prepare('SELECT * FROM orders WHERE order_key=?').bind(key);
  let order = await lookup.first();
  if (!order || (order.record_state && order.record_state !== 'active')) {
    return J({ ok:false, erro:'Pedido ativo não encontrado.' },404,headers);
  }
  if (scheduledPixPending(order)) return scheduledPixRequiredResponse(headers);
  if (roomReleasePending(order)) {
    const releaseFields = [
      'record_state','production_status','delivery_status','production_started_at_utc',
      'scheduled_started_at_utc','ready_at_utc','delivered_at_utc','items_json',
    ];
    const unchanged = releaseFields.map(field => field + ' IS ?').join(' AND ');
    await db.prepare(`UPDATE orders
      SET room_production_release_required=1,
        room_production_released_at_utc=CURRENT_TIMESTAMP,
        production_started_at_utc=COALESCE(production_started_at_utc,CURRENT_TIMESTAMP),
        scheduled_started_at_utc=CASE WHEN scheduled_day IS NOT NULL THEN COALESCE(scheduled_started_at_utc,CURRENT_TIMESTAMP) ELSE scheduled_started_at_utc END,
        updated_at_utc=CURRENT_TIMESTAMP
      WHERE order_key=? AND origin_type='Quarto' AND room_production_released_at_utc IS NULL AND ${unchanged}`)
      .bind(key,...releaseFields.map(field => order[field] ?? null)).run();
    order = await lookup.first();
  }
  if (!order?.room_production_released_at_utc || !roomNeedsRelease(order) || (order.record_state && order.record_state !== 'active')) {
    return J({ ok:false, erro:'O pedido não está aguardando liberação para produção. Atualize a fila.' },409,headers);
  }
  deferWhatsappOrder(ctx,env,key,['production','pix'],url.origin);
  const [detail] = await withRoomWhatsappStatus(env,[row(order)]);
  return J({ ok:true, order:detail, whatsapp:{ status:detail.room_whatsapp_status } },200,headers);
}

function kitchenCategory(i){return String(i?.category||i?.category_name||i?.product_category||i?.group||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase()}
function isKitchenItem(i){const n=String(orderItemName(i)).toLowerCase(),category=kitchenCategory(i),bev=['água','agua','refrigerante','coca','pepsi','guaraná','guarana','suco','sumo','café','cafe','heineken','cerveja','energético','energetico','shake'],counter=['cocada','pé de moleque','pe de moleque','escova de dente','pasta de dente','carregador','cabo para iphone','cabo para samsung','bala'],nonKitchenCategories=['bebidas','cafes','mercearia','doces','limpeza pessoal','informatica','conveniencia'],kitchenCategories=['pratos executivos','cuscuz','omeletes','tapiocas','lanches','hamburgueres','espetinhos','extras','acompanhamentos'];if(nonKitchenCategories.includes(category)||bev.some(x=>n.includes(x))||counter.some(x=>n.includes(x)))return false;if(kitchenCategories.includes(category))return true;if(i&&i.kitchen_item===true)return true;if(i&&i.kitchen_item===false)return false;return true}
function isLegacyCounterOnlyOrder(order){return order?.origin_type==='Balcao'&&parse(order.destination_meta_json||'{}')?.from_menu!==true&&String(order.production_status||'').trim().toLowerCase()==='pronto'&&String(order.delivery_status||'').trim().toLowerCase()==='entregue'}

function kitchenItemSnapshot(items) {
  return JSON.stringify(items.map(item => {
    const {production_status, ...description} = item;
    return description;
  }));
}

async function kitchenReadyRoute(request, env, url, headers, ctx) {
  const route = url.pathname.match(/^\/staff-orders\/([^/]+)\/kitchen-ready$/);
  if (!route || request.method !== 'POST') return null;
  const key = decodeURIComponent(route[1]);
  const body = await request.json().catch(()=>null);
  if (!['item','all'].includes(body?.mode) || typeof body?.itemsSnapshot !== 'string' || body.itemsSnapshot.length > 100000
    || (body.mode === 'item' && (!Number.isSafeInteger(body.itemIndex) || body.itemIndex < 0))) {
    return J({ok:false,erro:'A ação de liberação é inválida.'},400,headers);
  }
  const db = env.ORDER_DB;
  const current = () => db.prepare('SELECT * FROM orders WHERE order_key=?').bind(key).first();
  const changed = () => J({ok:false,erro:'O pedido mudou durante o preparo. Confira os pratos e tente de novo.'},409,headers);
  const ready = value => String(value || '').trim().toLowerCase() === 'pronto';
  for (let attempt=0;attempt<4;attempt++) {
    const order = await current();
    if (!order || (order.record_state || 'active') !== 'active') return J({ok:false,erro:'Pedido ativo não encontrado.'},404,headers);
    if (scheduledPixPending(order)) return scheduledPixRequiredResponse(headers);
    if (roomReleasePending(order)) return roomReleaseRequiredResponse(headers);
    if (isLegacyCounterOnlyOrder(order)) {
      return J({ok:false,erro:'Este pedido de balcão não está na fila da cozinha.'},409,headers);
    }
    const items = parse(order.items_json);
    if (!Array.isArray(items) || kitchenItemSnapshot(items) !== body.itemsSnapshot) return changed();
    const candidates = items.filter(isKitchenItem);
    const selected = body.mode === 'all' ? candidates : [items[body.itemIndex]].filter(item=>item && isKitchenItem(item));
    if (!selected.length) return J({ok:false,erro:'Nenhum prato do pedido foi selecionado.'},400,headers);
    if (selected.every(item=>ready(item.production_status))) return J({ok:true,order:row(order)},200,headers);
    for (const item of selected) item.production_status='pronto';
    const complete = candidates.every(item=>ready(item.production_status));
    const itemsJson = JSON.stringify(items);
    if (itemsJson.length > 100000) return J({ok:false,erro:'O pedido excede o limite para registrar o preparo.'},409,headers);
    const status = complete ? 'pronto' : 'aguardando';
    const updated = await db.prepare(`UPDATE orders
      SET items_json=?,production_status=?,updated_at_utc=CURRENT_TIMESTAMP,
        production_started_at_utc=CASE WHEN ? THEN COALESCE(production_started_at_utc,created_at_utc) ELSE production_started_at_utc END,
        ready_at_utc=CASE WHEN ? THEN COALESCE(ready_at_utc,CURRENT_TIMESTAMP) ELSE ready_at_utc END
      WHERE order_key=? AND COALESCE(record_state,'active')='active' AND items_json IS ? AND production_status IS ?`)
      .bind(itemsJson,status,complete?1:0,complete?1:0,key,order.items_json,order.production_status ?? null).run();
    if (!updated.meta?.changes) continue;
    if (complete) deferWhatsappOrder(ctx,env,key,['ready'],url.origin);
    return J({ok:true,order:row(await current())},200,headers);
  }
  return changed();
}

const dailyCloseMoney = new Intl.NumberFormat('pt-BR', {style:'currency',currency:'BRL'});
const dailyClosePercent = new Intl.NumberFormat('pt-BR', {maximumFractionDigits:1});
const dailyCloseFixedHolidays = {
  '01-01':'Confraternização Universal', '04-21':'Tiradentes', '05-01':'Dia do Trabalho',
  '06-24':'São João', '07-02':'Independência da Bahia', '07-26':'Nossa Senhora Santana',
  '09-07':'Independência do Brasil', '10-12':'Nossa Senhora Aparecida', '11-02':'Finados',
  '11-15':'Proclamação da República', '11-20':'Consciência Negra', '12-25':'Natal',
};

function dailyCloseHoliday(day) {
  const fixed = dailyCloseFixedHolidays[day.slice(5)];
  if (fixed) return fixed;
  // Gregorian Easter date (Meeus/Jones/Butcher), used for the municipal holidays.
  const year = Number(day.slice(0,4)), cycle = year % 19, century = Math.floor(year / 100), part = year % 100;
  const moonAdjustment = Math.floor((century-Math.floor((century+8)/25)+1)/3);
  const lunar = (19 * cycle + century - Math.floor(century / 4) - moonAdjustment + 15) % 30;
  const week = (32 + 2 * (century % 4) + 2 * Math.floor(part / 4) - lunar - part % 4) % 7;
  const correction = Math.floor((cycle + 11 * lunar + 22 * week) / 451);
  const total = lunar + week - 7 * correction + 114;
  const easter = `${year}-${String(Math.floor(total / 31)).padStart(2,'0')}-${String(total % 31 + 1).padStart(2,'0')}`;
  if (day === calendarAddDays(easter,-2)) return 'Sexta-feira da Paixão';
  if (day === calendarAddDays(easter,60)) return 'Corpus Christi';
  return null;
}

function dailyCloseOpenWeekday(calendar, day) {
  const weekday = calendarDate(day).getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  const hours = getCalendarHours(calendar,day);
  return Boolean(hours[0] || hours[2]);
}

function dailyCloseMonth(day) {
  const first = day.slice(0,7) + '-01';
  const next = calendarDate(first);
  next.setUTCMonth(next.getUTCMonth()+1);
  return {first, last:calendarAddDays(next.toISOString().slice(0,10),-1)};
}

function dailyCloseMonthSchedule(calendar, day) {
  const {first,last} = dailyCloseMonth(day);
  const open = [];
  for (let current=first;current<=last;current=calendarAddDays(current,1)) {
    if (dailyCloseOpenWeekday(calendar,current)) open.push(current);
  }
  return open;
}

function dailyCloseNextDay(calendar, day) {
  const exceptions = Object.keys(calendar.exceptions).sort();
  if (!calendar.week.slice(1,6).some(hours=>hours[0] || hours[2])) {
    return exceptions.find(date=>date>day && dailyCloseOpenWeekday(calendar,date)) || null;
  }
  const searchUntil = exceptions.at(-1)>day ? calendarAddDays(exceptions.at(-1),7) : calendarAddDays(day,7);
  for (let date=calendarAddDays(day,1);date<=searchUntil;date=calendarAddDays(date,1)) {
    if (dailyCloseOpenWeekday(calendar,date)) return date;
  }
  return null;
}

function dailyCloseStamp(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const instant = value.trim().replace(' ','T');
  const parsed = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(instant) ? instant : instant+'Z');
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function dailyCloseLocalDay(value) {
  const instant = dailyCloseStamp(value);
  return instant ? CALENDAR_DAYS.format(instant) : null;
}

function dailyCloseSaleDay(order) {
  return calendarDate(order.scheduled_day) ? order.scheduled_day : order.day;
}

function dailyCloseActive(order) {
  return !order.record_state || order.record_state==='active';
}

function dailyCloseCents(value) {
  const amount = Number(value);
  return Number.isSafeInteger(amount) && amount>0 ? amount : 0;
}

function dailyCloseComplimentary(order,cutoff) {
  const instant = dailyCloseStamp(order.complimentary_at_utc);
  if (instant && instant.getTime()>cutoff) return {value:0,cost:0,instant};
  const value = dailyCloseCents(order.complimentary_value_cents);
  const cost = dailyCloseCents(order.complimentary_cost_cents);
  return {value,cost,instant};
}

function dailyCloseOrderTime(order) {
  const instant = dailyCloseStamp(order.created_at_utc);
  return (calendarDate(order.scheduled_day) ? order.scheduled_time : '') ||
    String(order.created_at_local||'').match(/(?:^|[ T])(\d{2}:\d{2})(?::\d{2})?$/)?.[1] ||
    (instant ? CALENDAR_HOURS.format(instant) : '');
}

function dailyCloseOrderThrough(order,day,cutoff) {
  const created = dailyCloseStamp(order.created_at_utc);
  if (created && created.getTime()>cutoff) return false;
  const date = dailyCloseSaleDay(order);
  if (!date || date>day) return true; // Forecast also needs future reservations entered before the cutoff.
  const time = dailyCloseOrderTime(order);
  return date<day || !time || dailyCloseClockAt(date,time)<=cutoff;
}

function dailyClosePaid(order, total, day, cutoff=Infinity) {
  const payments = parse(order.payment_allocations_json || '[]');
  const seen = new Set();
  let allocations = 0, throughDay = 0, received = 0;
  for (const payment of Array.isArray(payments) ? payments : []) {
    const key = payment?.payment_id || payment?.group_id;
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    const amount = dailyCloseCents(payment?.amount_cents);
    const isBilling = payment?.billing_settlement===true || f123CashMethodKey(payment?.payment_method)==='faturamento';
    const instant = dailyCloseStamp(payment?.created_at_utc);
    const date = instant ? CALENDAR_DAYS.format(instant) : null;
    allocations += amount;
    if (!instant || (date<=day && instant.getTime()<=cutoff)) throughDay += amount;
    if (!isBilling && date===day && instant?.getTime()<=cutoff) received += amount;
  }
  const recorded = Math.max(dailyCloseCents(order.payment_paid_cents),allocations);
  const markedPaid = String(order.payment_status||'').trim().toLowerCase()==='pago';
  const finalInstant = dailyCloseStamp(order.paid_at_utc);
  const finalPayment = finalInstant ? CALENDAR_DAYS.format(finalInstant) : null;
  const unexplained = Math.max(0,Math.min(total,markedPaid?total:recorded)-allocations);
  const finalThroughCutoff = !finalInstant || (finalPayment<=day && finalInstant.getTime()<=cutoff);
  const paid = Math.min(total,throughDay+(finalThroughCutoff ? unexplained : 0));
  if (finalPayment===day && finalThroughCutoff) received += unexplained;
  return {paid, received:Math.min(paid,received)};
}

function dailyCloseOrderItems(order) {
  const items = parse(order.items_json || '[]');
  const meta = parse(order.destination_meta_json || '{}');
  if (order.origin_type==='Balcao' && meta?.from_menu!==true) return [];
  return Array.isArray(items) ? items.filter(item=>item && isKitchenItem(item)) : [];
}

function dailyCloseSales(orders, day, cutoff) {
  const sales = {orders:0,dishes:0,grossCents:0,receivedCents:0,pendingOrders:0,pendingCents:0,heldRooms:0,
    pendingKitchen:0,pendingPrepay:0,pendingTodayOrders:0,pendingTodayCents:0,canceledOrders:0,canceledReceivedCents:0,complimentaryCostCents:0,skewerCostCents:0,topDish:null,peak:null};
  const products = new Map(), slots = new Map();
  for (const order of orders) {
    const serviceDay = dailyCloseSaleDay(order);
    const total = dailyCloseCents(order.total_cents);
    const {paid,received} = dailyClosePaid(order,total,day,cutoff);
    if (!dailyCloseActive(order)) {
      if (serviceDay===day) sales.canceledOrders++;
      sales.canceledReceivedCents += received;
      continue;
    }
    sales.receivedCents += received;
    const complimentary = dailyCloseComplimentary(order,cutoff);
    const complimentaryDay = complimentary.instant ? CALENDAR_DAYS.format(complimentary.instant) : serviceDay;
    if (complimentaryDay===day) sales.complimentaryCostCents += complimentary.cost;
    const pendingPrepay = scheduledPixRequired(order) && paid<total;
    if (pendingPrepay) sales.pendingPrepay++;
    if (!serviceDay || serviceDay>day) continue;
    const items = dailyCloseOrderItems(order);
    const saleCents = Math.max(0,total-complimentary.value);
    const outstanding = Math.max(0,saleCents-paid);
    if (outstanding) { sales.pendingOrders++; sales.pendingCents+=outstanding; }
    const released = dailyCloseStamp(order.room_production_released_at_utc);
    const ready = dailyCloseStamp(order.ready_at_utc);
    if (roomReleasePending(order) || (order.origin_type==='Quarto' && released?.getTime()>cutoff)) sales.heldRooms++;
    else if (!pendingPrepay && (ready?.getTime()>cutoff || String(order.production_status||'').trim().toLowerCase()!=='pronto'
      && items.some(item=>String(item.production_status||'').trim().toLowerCase()!=='pronto'))) sales.pendingKitchen++;
    if (serviceDay!==day || (complimentary.value && !saleCents)) continue;
    sales.orders++;
    sales.grossCents += saleCents;
    sales.skewerCostCents += f124SkewerSoldCost(order,complimentary.value,cutoff);
    if (outstanding) { sales.pendingTodayOrders++; sales.pendingTodayCents+=outstanding; }
    let dishes = 0;
    for (const item of items) {
      const quantity = Number(item.quantity ?? 1);
      if (!Number.isSafeInteger(quantity) || quantity<=0) continue;
      dishes += quantity;
      const name = String(item.name || '').replace(/\s+/g,' ').trim();
      if (name) products.set(name,(products.get(name)||0)+quantity);
    }
    sales.dishes += dishes;
    const time = dailyCloseOrderTime(order);
    if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      const key = time.slice(0,2)+(Number(time.slice(3))<30?':00':':30');
      const slot = slots.get(key) || {time:key,orders:0,dishes:0};
      slot.orders++;
      slot.dishes += dishes;
      slots.set(key,slot);
    }
  }
  const top = [...products].sort((left,right)=>right[1]-left[1] || left[0].localeCompare(right[0],'pt-BR'))[0];
  if (top) sales.topDish={name:top[0],quantity:top[1]};
  sales.peak = [...slots.values()].sort((left,right)=>right.orders-left.orders || right.dishes-left.dishes || left.time.localeCompare(right.time))[0] || null;
  return sales;
}

function dailyCloseOccupancy(day, settings) {
  const observed = settings.occupiedRoomsByDay?.[day];
  if (Number.isInteger(observed) && observed>=0 && observed<=110) return {low:observed,high:observed,observed:true};
  const weekday = calendarDate(day).getUTCDay(), month = Number(day.slice(5,7));
  const [low,high] = weekday===0 ? [30,50] : weekday>=5 ? [50,60] : month>=3 && month<=11 ? [80,90] : [70,70];
  return {low:110*low/100,high:110*high/100,observed:false};
}

function dailyCloseWeatherType(value) {
  const text = String(value?.condition || value?.label || value?.text || '').toLowerCase();
  if (/chuva|pancada|temporal|tempestade|trovoada|garoa|chuv/.test(text)) return 'rain';
  if (/sol|claro|aberto/.test(text)) return 'sun';
  if (/nublado|encoberto|nebulosidade/.test(text)) return 'cloud';
  return null;
}

function dailyCloseWeather(day, weather) {
  const entry = Array.isArray(weather?.days) ? weather.days.find(value=>value.date===day) : weather?.date===day ? weather : null;
  if (!entry?.condition) return null;
  return {condition:String(entry.condition).replace(/\s+/g,' ').trim(),type:dailyCloseWeatherType(entry),minC:Number.isFinite(entry.min_c)?entry.min_c:null,
    maxC:Number.isFinite(entry.max_c)?entry.max_c:null,stale:Boolean(weather.stale),source:weather.source || 'CPTEC/INPE'};
}

function dailyCloseEvent(day, settings) {
  const event = settings.eventByDay?.[day];
  if (!(typeof event?.name==='string' && event.name.trim())) return null;
  return {name:event.name.replace(/\s+/g,' ').trim().slice(0,100),adjustmentPct:Number.isFinite(event.adjustmentPct)?event.adjustmentPct:null};
}

function dailyClosePercentile(numbers, fraction) {
  const sorted = numbers.slice().sort((a,b)=>a-b);
  const position = (sorted.length-1)*fraction, lower = Math.floor(position);
  return Math.round(sorted[lower]+(sorted[Math.ceil(position)]-sorted[lower])*(position-lower));
}

function dailyCloseForecast({orders,day,nextDay,calendar,settings,occupiedRooms,holidayEve,event,weather}) {
  const oldest = calendarAddDays(day,-91);
  const samples = new Map();
  let knownGrossCents = 0;
  for (const order of orders) {
    if (!dailyCloseActive(order)) continue;
    const date = dailyCloseSaleDay(order);
    const amount = Math.max(0,dailyCloseCents(order.total_cents)-dailyCloseComplimentary(order,Infinity).value);
    if (date===nextDay) knownGrossCents += amount;
    if (!date || date<oldest || date>day) continue;
    const reference = samples.get(date) || {date,roomCents:0,otherCents:0,weather:null};
    reference[order.origin_type==='Quarto'?'roomCents':'otherCents']+=amount;
    reference.weather ||= dailyCloseWeatherType(parse(order.weather_json||'{}'));
    samples.set(date,reference);
  }
  for (const [date,hours] of Object.entries(calendar.exceptions)) {
    if (date>=oldest && date<=day && (hours[0] || hours[2]) && !samples.has(date)) {
      samples.set(date,{date,roomCents:0,otherCents:0,weather:null});
    }
  }
  const weekday = calendarDate(nextDay).getUTCDay();
  const weekdays = [...samples.values()].filter(sample=>{
    const dayOfWeek = calendarDate(sample.date)?.getUTCDay();
    return dayOfWeek>=1 && dayOfWeek<=5;
  }).sort((a,b)=>b.date.localeCompare(a.date));
  const comparable = weekdays.filter(sample=>calendarDate(sample.date).getUTCDay()===weekday);
  let basis = comparable.length ? 'mesmo dia da semana' : 'outros dias em operação';
  let history = comparable.length ? comparable : weekdays;
  const adjustments = [];
  const apply = (label,pct) => {
    if (!Number.isFinite(pct)) return;
    adjustments.push({label,pct:Math.max(-100,Math.min(200,pct))});
  };
  const freshWeather = weather && !weather.stale && weather.type;
  if (freshWeather && !(weather.type==='rain' && Number.isFinite(settings.rainAdjustmentPct))) {
    const matches = history.filter(sample=>sample.weather===freshWeather);
    if (matches.length>=3) { history=matches; basis+=' e clima semelhante'; }
  }
  if (holidayEve) apply('Véspera de feriado',settings.holidayEveAdjustmentPct);
  if (freshWeather==='rain') apply('Previsão de chuva',settings.rainAdjustmentPct);
  if (event) apply(event.name,event.adjustmentPct);
  history = history.slice(0,10);
  const roomsAt = (occupiedRooms.low+occupiedRooms.high)/2;
  const factor = adjustments.reduce((combined,item)=>combined*(1+item.pct/100),1);
  const transfer = (sample,roomCount) => {
    const older = dailyCloseOccupancy(sample.date,settings), occupiedThen = (older.low+older.high)/2;
    const hotelSales = occupiedThen>0 ? sample.roomCents * roomCount / occupiedThen : sample.roomCents;
    return (sample.otherCents+hotelSales)*factor;
  };
  const estimate = (roomCount,fraction) => history.length
    ? Math.max(knownGrossCents,dailyClosePercentile(history.map(sample=>transfer(sample,roomCount)),fraction)) : null;
  return {lowCents:estimate(occupiedRooms.low,.25),estimateCents:estimate(roomsAt,.5),highCents:estimate(occupiedRooms.high,.75),
    sampleSize:history.length,basis:history.length?basis:null,knownGrossCents,adjustments};
}

function dailyCloseDishQuantity(order) {
  return dailyCloseOrderItems(order).reduce((sum,item)=>sum+dailyCloseCents(item.quantity ?? 1),0);
}

function dailyCloseMonthTotals(orders,month,day,cutoff) {
  const monthTotals = {grossCents:0,receivedCents:0,orders:0,dishes:0,complimentaryCostCents:0,skewerCostCents:0};
  const beforeMonth = calendarAddDays(month.first,-1);
  for (const order of orders) {
    if (!dailyCloseActive(order)) continue;
    const date = dailyCloseSaleDay(order);
    const total = dailyCloseCents(order.total_cents);
    const complimentary = dailyCloseComplimentary(order,cutoff);
    const complimentaryDay = complimentary.instant ? CALENDAR_DAYS.format(complimentary.instant) : date;
    const saleCents = Math.max(0,total-complimentary.value);
    if (complimentaryDay>=month.first && complimentaryDay<=day) monthTotals.complimentaryCostCents += complimentary.cost;
    const received = dailyClosePaid(order,total,day,cutoff).paid-dailyClosePaid(order,total,beforeMonth).paid;
    monthTotals.receivedCents += Math.max(0,received);
    const weekday = calendarDate(date)?.getUTCDay();
    if (date<month.first || date>day || !(weekday>=1 && weekday<=5) || (complimentary.value && !saleCents)) continue;
    monthTotals.grossCents += saleCents;
    monthTotals.skewerCostCents += f124SkewerSoldCost(order,complimentary.value,cutoff);
    monthTotals.dishes += dailyCloseDishQuantity(order);
    monthTotals.orders++;
  }
  return monthTotals;
}

function dailyCloseActions(sales,next,settings) {
  const names = settings.responsibles || {};
  return [
    {role:'Caixa',name:names.cash || '',task:[
      sales.pendingOrders ? 'conferir '+sales.pendingOrders+' pagamentos' : '',
      sales.pendingPrepay ? 'revisar '+sales.pendingPrepay+' Pix de agendamento' : ''
    ].filter(Boolean).join(', ') || 'conferir o fechamento'},
    {role:'Cozinha',name:names.kitchen || '',task:[
      sales.heldRooms ? sales.heldRooms+' quartos a liberar' : '',
      sales.pendingKitchen ? sales.pendingKitchen+' pedidos em produção' : '',
      next?.scheduledDishes ? 'planejar '+next.scheduledDishes+' pratos agendados' : next ? 'planejar o pré-preparo' : 'revisar o estoque'
    ].filter(Boolean).join(', ')},
    {role:'Gestão',name:names.manager || '',task:next?.event ? 'confirmar evento e escala' :
      next?.occupiedRooms && !next.occupiedRooms.observed ? 'confirmar ocupação e escala' : 'adequar compras e equipe'}
  ];
}

function dailyCloseActionText(action,short=false) {
  const assigned = short ? action.name.split(' ')[0].slice(0,13) : action.name;
  const name = assigned ? ' ('+assigned+')' : '';
  const line = action.role+name+' · '+action.task;
  const max = {Caixa:60,Cozinha:70,Gestão:54}[action.role];
  return short && line.length>max ? line.slice(0,max-1)+'…' : line;
}

async function buildDailyCloseReport(env, day, settings={}, {now=new Date(),weather=null,calendar=null,close=null}={}) {
  if (!calendarDate(day) || day>CALENDAR_DAYS.format(now)) throw Error('O fechamento precisa de uma data válida até hoje.');
  const db = env.ORDER_DB;
  calendar ||= await readCalendar(db);
  const nextDay = dailyCloseNextDay(calendar,day);
  const cutoff = Math.min(now.getTime(),close?.time ?? now.getTime());
  const month = dailyCloseMonth(day), oldest = calendarAddDays(day,-91);
  const rows = await db.prepare(`SELECT day, scheduled_day, scheduled_time, origin_type, total_cents,
    items_json, destination_meta_json, created_at_local, created_at_utc, paid_at_utc, payment_allocations_json,
    payment_paid_cents, payment_status, record_state, production_status, delivery_status, delivered_at_utc,
    production_started_at_utc, scheduled_started_at_utc, ready_at_utc, room_production_release_required,
    room_production_released_at_utc, weather_json, scheduled_pix_required, complimentary_at_utc, complimentary_value_cents, complimentary_cost_cents FROM orders
    WHERE (COALESCE(NULLIF(scheduled_day,''),day) BETWEEN ? AND ?)
      OR (COALESCE(record_state,'active')='active' AND day<=? AND (
        COALESCE(payment_status,'pendente') NOT IN ('pago','gratuito') OR COALESCE(production_status,'aguardando') <> 'pronto'))
      OR date(complimentary_at_utc,'-3 hours') BETWEEN ? AND ?
      OR date(paid_at_utc,'-3 hours') BETWEEN ? AND ?
      OR EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(payment_allocations_json) THEN payment_allocations_json ELSE '[]' END) AS payment
        WHERE CASE WHEN payment.type='object' THEN date(json_extract(payment.value,'$.created_at_utc'),'-3 hours') END BETWEEN ? AND ?)`)
    .bind(oldest,nextDay || day,day,month.first,day,month.first,day,month.first,day).all();
  const orders = (rows.results || []).filter(order=>dailyCloseOrderThrough(order,day,cutoff));
  const sales = dailyCloseSales(orders,day,cutoff);
  const monthTotals = dailyCloseMonthTotals(orders,month,day,cutoff);
  const monthGrossCents = monthTotals.grossCents;
  const openDates = dailyCloseMonthSchedule(calendar,day);
  const remainingOpenDays = openDates.filter(date=>date>day).length;
  const monthlyGoalCents = dailyCloseCents(settings.monthlyGoalCents) || null;
  const standardDailyCents = dailyCloseCents(settings.dailyGoalCents) || null;
  const dailyGoalCents = standardDailyCents || (monthlyGoalCents && openDates.length ? Math.ceil(monthlyGoalCents/openDates.length) : null);
  const remainingCents = monthlyGoalCents===null ? null : Math.max(0,monthlyGoalCents-monthGrossCents);
  const goals = {dailyGoalCents,dailyPct:dailyGoalCents?sales.grossCents/dailyGoalCents*100:null,
    dailyDifferenceCents:dailyGoalCents?sales.grossCents-dailyGoalCents:null,monthlyGoalCents,monthGrossCents,
    monthlyPct:monthlyGoalCents?monthGrossCents/monthlyGoalCents*100:null,remainingCents,openDays:openDates.length,remainingOpenDays,
    neededPerOpenDayCents:remainingOpenDays && remainingCents!==null ? Math.ceil(remainingCents/remainingOpenDays) : null};
  let next = null;
  if (nextDay) {
    const hours = getCalendarHours(calendar,nextDay), occupiedRooms = dailyCloseOccupancy(nextDay,settings);
    const holiday = dailyCloseHoliday(nextDay), holidayEve = dailyCloseHoliday(calendarAddDays(nextDay,1));
    const event = dailyCloseEvent(nextDay,settings), forecastWeather = dailyCloseWeather(nextDay,weather);
    const forecast = dailyCloseForecast({orders,day,nextDay,calendar,settings,occupiedRooms,holidayEve,event,weather:forecastWeather});
    const sameMonth = nextDay.slice(0,7)===day.slice(0,7);
    const available = sameMonth ? remainingOpenDays : dailyCloseMonthSchedule(calendar,nextDay).length;
    const balance = sameMonth ? remainingCents : monthlyGoalCents;
    const objectiveCents = standardDailyCents || (available && balance!==null ? Math.ceil(balance/available) : null);
    const forecastDifferenceCents = forecast.estimateCents===null || objectiveCents===null ? null : forecast.estimateCents-objectiveCents;
    const scheduledDishes = orders.reduce((sum,order)=>dailyCloseActive(order) && order.scheduled_day===nextDay ? sum+dailyCloseDishQuantity(order) : sum,0);
    next={day:nextDay,hours,occupiedRooms,holiday,holidayEve,event,weather:forecastWeather,forecast,objectiveCents,forecastDifferenceCents,scheduledDishes};
  }
  const alerts = [];
  if (sales.canceledReceivedCents) alerts.push(`${dailyCloseAmount(sales.canceledReceivedCents)} em recebimentos de pedidos cancelados ou inativos para conferir à parte.`);
  if (sales.heldRooms) alerts.push('Confira a fila de liberação dos pedidos de quarto.');
  if (remainingCents>0 && !remainingOpenDays) alerts.push('O calendário está sem mais dias de operação neste mês.');
  if (next && !next.forecast.sampleSize) alerts.push('Ainda não há histórico para uma previsão de vendas.');
  else if (next && next.forecast.sampleSize<3) alerts.push('Previsão preliminar baseada em poucos dias comparáveis.');
  return {day,shift:close?.shift || null,cutoffAt:new Date(cutoff).toISOString(),preliminary:Boolean(close && close.time>now.getTime()),
    sales,goals,monthTotals,next,actions:dailyCloseActions(sales,next,settings),alerts};
}

function dailyCloseAmount(cents) {
  return cents===null ? 'sem valor definido' : dailyCloseMoney.format(cents/100);
}

function dailyCloseDateLabel(day) {
  return day.split('-').reverse().join('/');
}

function dailyCloseNextText(next) {
  if (!next) return 'Sem próximo dia útil aberto no calendário.';
  const {forecast,occupiedRooms,weather} = next;
  let prediction = 'Histórico insuficiente para estimar vendas';
  if (forecast.estimateCents!==null) {
    prediction = forecast.lowCents===forecast.highCents ? `Previsão de ${dailyCloseAmount(forecast.estimateCents)}`
      : `Previsão de ${dailyCloseAmount(forecast.lowCents)} a ${dailyCloseAmount(forecast.highCents)}`;
    prediction += ` (${forecast.sampleSize} ${forecast.sampleSize===1?'dia':'dias'})`;
  }
  const rooms = occupiedRooms.low===occupiedRooms.high ? String(occupiedRooms.low) : `${occupiedRooms.low} a ${occupiedRooms.high}`;
  const details = [`${dailyCloseDateLabel(next.day)} às ${next.hours[2] || next.hours[0]}`,prediction,`objetivo ${dailyCloseAmount(next.objectiveCents)}`,
    `${rooms} quartos ${occupiedRooms.observed?'informados':'estimados'}`];
  if (forecast.knownGrossCents && forecast.estimateCents===null) details.push(`${dailyCloseAmount(forecast.knownGrossCents)} em reservas`);
  if (next.holiday) details.push(next.holiday);
  if (next.holidayEve) details.push('véspera de '+next.holidayEve);
  details.push(next.event ? next.event.name.slice(0,55) : 'sem evento cadastrado');
  details.push(weather ? weather.condition.slice(0,38)+(weather.stale?' (em cache)':'') : 'clima indisponível');
  return details.join(' · ');
}

function dailyCloseTemplateValues(report, recipientName) {
  const {sales,goals,next} = report;
  const comparison = goals.dailyDifferenceCents===0 ? 'meta atingida'
    : `${dailyCloseAmount(Math.abs(goals.dailyDifferenceCents ?? 0))} ${goals.dailyDifferenceCents>0?'acima':'abaixo'}`;
  const daily = goals.dailyPct===null ? 'meta do dia a definir'
    : `${dailyClosePercent.format(goals.dailyPct)}% de ${dailyCloseAmount(goals.dailyGoalCents)} (${comparison})`;
  const monthlyBase = `mês ${dailyCloseAmount(goals.monthGrossCents)}`;
  const monthly = goals.monthlyPct===null ? monthlyBase :
    `${monthlyBase} (${dailyClosePercent.format(goals.monthlyPct)}%), faltam ${dailyCloseAmount(goals.remainingCents)} em ${goals.remainingOpenDays} dias`;
  const complimentary = sales.complimentaryCostCents ? ' · Cortesias (CMV) '+dailyCloseAmount(sales.complimentaryCostCents) : '';
  const skewerCost = sales.skewerCostCents ? ' · CMV dos espetinhos '+dailyCloseAmount(sales.skewerCostCents) : '';
  const monthDishes = report.monthTotals ? ' · '+report.monthTotals.dishes+' pratos no mês' : '';
  const peak = sales.peak ? `Pico às ${sales.peak.time} (${sales.peak.orders} pedidos)` : '';
  const top = sales.topDish ? `${sales.topDish.name.slice(0,45)} liderou (${sales.topDish.quantity})` : '';
  return [
    String(recipientName||'Gestão').trim().replace(/\s+/g,' ').slice(0,60) || 'Gestão',[dailyCloseShiftNames[report.shift],dailyCloseDateLabel(report.day)].filter(Boolean).join(' · '),
    `${sales.dishes} pratos, ${sales.orders} pedidos · ${dailyCloseAmount(sales.grossCents)} vendidos · ${dailyCloseAmount(sales.receivedCents)} recebidos${complimentary}${skewerCost}`,
    `${sales.pendingOrders} pagamentos (${dailyCloseAmount(sales.pendingCents)}), ${sales.heldRooms} quartos a liberar e ${sales.pendingKitchen} pedidos na cozinha`,
    `${daily} · ${monthly}${monthDishes}`,dailyCloseNextText(next),
    report.actions?.map(action=>dailyCloseActionText(action,true)).join(' • ') || [peak,top].filter(Boolean).join(' · ') || 'Sem destaque de movimento.'
  ];
}

function dailyCloseMessage(report, recipientName) {
  const [name,date,sales,pending,goals,next,highlight] = dailyCloseTemplateValues(report,recipientName);
  const lines = [`Fechamento do Restaurante Seabra · ${date}`,`Olá, ${name}.`,`Vendas · ${sales}`,`Pendências · ${pending}`,
    `Metas · ${goals}`,`Próximo dia · ${next}`,highlight];
  if (report.next?.forecastDifferenceCents!==null && report.next?.forecastDifferenceCents!==undefined) {
    const diff = report.next.forecastDifferenceCents;
    lines.push(diff===0 ? 'A previsão central coincide com o objetivo.'
      : `A previsão central fica ${dailyCloseAmount(Math.abs(diff))} ${diff>0?'acima':'abaixo'} do objetivo.`);
  }
  if (report.actions) lines.splice(6,1,'Atividades por responsável',...report.actions.map(action=>dailyCloseActionText(action)));
  if (report.preliminary) lines.splice(1,0,'Prévia parcial, turno ainda aberto.');
  if (report.monthTotals) {
    const totals = report.monthTotals;
    lines.splice(5,0,`Acumulado no mês · ${totals.dishes} pratos, ${totals.orders} pedidos, ${dailyCloseAmount(totals.grossCents)} vendidos e ${dailyCloseAmount(totals.receivedCents)} recebidos no Caixa.`);
    if (report.sales.complimentaryCostCents || totals.complimentaryCostCents) lines.push(`Custo das cortesias · ${dailyCloseAmount(report.sales.complimentaryCostCents)} no dia, ${dailyCloseAmount(totals.complimentaryCostCents)} no mês.`);
    if (totals.skewerCostCents) lines.push(`CMV dos espetinhos no mês · ${dailyCloseAmount(totals.skewerCostCents)}.`);
    if (report.sales.pendingPrepay) lines.push(`Agendamentos aguardando confirmação do Pix · ${report.sales.pendingPrepay}.`);
  }
  return [...lines,...report.alerts].join('\n');
}


const dailyCloseShiftNames = {lunch:'Almoço',dinner:'Jantar'};
const dailyCloseRoles = {cash:'Caixa',kitchen:'Cozinha',manager:'Gestão'};

async function dailyCloseDatabase(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS daily_close_settings (
      id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, config_json TEXT NOT NULL, enabled_at INTEGER)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS daily_close_reports (
      service_day TEXT PRIMARY KEY, report_json TEXT NOT NULL, state TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, next_attempt_at INTEGER,
      accepted_id TEXT, error TEXT)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS daily_close_shift_reports (
      service_day TEXT NOT NULL, shift TEXT NOT NULL, report_json TEXT NOT NULL,
      PRIMARY KEY(service_day,shift))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS daily_close_shift_delivery (
      service_day TEXT NOT NULL, shift TEXT NOT NULL, recipient_id TEXT NOT NULL, state TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, next_attempt_at INTEGER,
      accepted_id TEXT, error TEXT, PRIMARY KEY(service_day,shift,recipient_id))`)
  ]);
}

function dailyCloseRecipient(input) {
  if (typeof input!=='string' || !/^[+\d() .-]{8,26}$/.test(input.trim())) return '';
  const digits = input.replace(/\D/g,'');
  const brazilian = /^55\d{10,11}$/.test(digits) ? digits.slice(2) : digits;
  return /^[1-9]\d(?:9\d{8}|[2-5]\d{7})$/.test(brazilian) ? '55'+brazilian : '';
}

function dailyCloseName(value) {
  return typeof value==='string' ? value.trim().replace(/\s+/g,' ') : '';
}

const dailyCloseDefaults = () => ({enabled:false,recipientName:'Caren',recipientPhone:'',recipientOptIn:false,
  secondRecipientName:'',secondRecipientPhone:'',secondRecipientOptIn:false,responsibles:{},
  monthlyGoalCents:0,dailyGoalCents:0,occupiedRoomsByDay:{},eventByDay:{},holidayEveAdjustmentPct:null,rainAdjustmentPct:null});

function dailyCloseRecipients(settings) {
  const recipients = [
    {name:settings.recipientName,phone:dailyCloseRecipient(settings.recipientPhone),optIn:settings.recipientOptIn},
    {name:settings.secondRecipientName,phone:dailyCloseRecipient(settings.secondRecipientPhone),optIn:settings.secondRecipientOptIn}
  ];
  return recipients.filter(recipient=>recipient.phone && recipient.optIn);
}

function normalizeDailyCloseSettings(raw) {
  if (!raw || typeof raw!=='object' || Array.isArray(raw) || !Number.isSafeInteger(raw.revision) || raw.revision<0) return null;
  const recipientName = dailyCloseName(raw.recipientName);
  const recipientPhone = dailyCloseRecipient(raw.recipientPhone);
  const secondRecipientName = dailyCloseName(raw.secondRecipientName);
  const secondRecipientPhone = dailyCloseRecipient(raw.secondRecipientPhone);
  const secondRecipientOptIn = raw.secondRecipientOptIn ?? false;
  const amount = value => Number.isSafeInteger(value) && value>=0 && value<=1_000_000_000;
  const percent = value => value==null || (typeof value==='number' && Number.isFinite(value) && value>=-100 && value<=200);
  const dates = map => map && typeof map==='object' && !Array.isArray(map) && Object.keys(map).length<=400 && Object.keys(map).every(calendarDate);
  const {enabled,recipientOptIn,monthlyGoalCents,dailyGoalCents,occupiedRoomsByDay,eventByDay,holidayEveAdjustmentPct,rainAdjustmentPct} = raw;
  if (typeof enabled!=='boolean' || typeof recipientOptIn!=='boolean' || !recipientName || recipientName.length>60 || (raw.recipientPhone && !recipientPhone)
    || typeof secondRecipientOptIn!=='boolean' || secondRecipientName.length>60 || (raw.secondRecipientPhone && !secondRecipientPhone)
    || (secondRecipientPhone && secondRecipientPhone===recipientPhone) || (secondRecipientOptIn && !secondRecipientPhone)
    || !amount(monthlyGoalCents) || !amount(dailyGoalCents) || !percent(holidayEveAdjustmentPct) || !percent(rainAdjustmentPct)
    || !dates(occupiedRoomsByDay) || !dates(eventByDay)) return null;
  const responsibles = {};
  for (const role of Object.keys(dailyCloseRoles)) {
    const name = dailyCloseName(raw.responsibles?.[role]);
    if (name.length>40) return null;
    if (name) responsibles[role] = name;
  }
  if (Object.values(occupiedRoomsByDay).some(value=>!Number.isInteger(value)||value<0||value>110)) return null;
  const events = {};
  for (const [day,event] of Object.entries(eventByDay)) {
    const label = dailyCloseName(event?.name);
    if (!label || label.length>100 || !percent(event.adjustmentPct)) return null;
    events[day] = {name:label,adjustmentPct:event.adjustmentPct??null};
  }
  const settings = {enabled,recipientName,recipientPhone,recipientOptIn,secondRecipientName,secondRecipientPhone,
    secondRecipientOptIn,responsibles,monthlyGoalCents,dailyGoalCents,occupiedRoomsByDay,eventByDay:events,
    holidayEveAdjustmentPct:holidayEveAdjustmentPct??null,rainAdjustmentPct:rainAdjustmentPct??null};
  if (enabled && (!dailyCloseRecipients(settings).length || !monthlyGoalCents)) return null;
  return settings;
}

async function readDailyCloseSettings(db) {
  const saved = await db.prepare('SELECT revision,config_json,enabled_at FROM daily_close_settings WHERE id=1').first();
  return {settings:{...dailyCloseDefaults(),...(saved ? JSON.parse(saved.config_json) : {}),revision:saved?.revision||0},enabledAt:saved?.enabled_at};
}

function dailyCloseTemplate(env) {
  return /^[a-z0-9_]{1,128}$/.test(env.WA_DAILY_REPORT_TEMPLATE || '') ? env.WA_DAILY_REPORT_TEMPLATE : '';
}

async function dailyCloseRecipientId(phone) {
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(phone));
  return [...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
}

async function dailyCloseStatus(env, settings) {
  const db = env.ORDER_DB;
  const recipients = dailyCloseRecipients(settings);
  const latestReports = await Promise.all(recipients.map(async recipient=>{
    const id = await dailyCloseRecipientId(recipient.phone);
    const saved = await db.prepare(`SELECT service_day,shift,state,updated_at,error FROM daily_close_shift_delivery
      WHERE recipient_id=? ORDER BY service_day DESC,CASE shift WHEN 'dinner' THEN 0 ELSE 1 END LIMIT 1`).bind(id).first();
    return saved ? {name:recipient.name || 'Gestão',day:saved.service_day,shift:saved.shift,state:saved.state,
      updatedAt:new Date(saved.updated_at).toISOString(),error:saved.error} : null;
  }));
  const whatsappReady = Boolean(whatsappConfig(env));
  const templateReady = Boolean(dailyCloseTemplate(env));
  return {whatsappReady,templateReady,active:settings.enabled && whatsappReady && templateReady && recipients.length>0,
    recipientCount:recipients.length,latestReports:latestReports.filter(Boolean)};
}

async function dailyCloseForecastWeather(env) {
  try {
    const response = await seabraWorker.fetch(new Request('https://worker.internal/weather-forecast',{signal:AbortSignal.timeout(3500)}),env);
    return response.ok ? await response.json() : null;
  } catch { return null; }
}

function dailyCloseClockAt(day, time) {
  // Times are in America/Bahia, UTC−03:00 for the supported calendar.
  return Date.parse(day+'T'+time+':00-03:00');
}

function dailyCloseShifts(calendar, day) {
  const [dinnerStart,dinnerEnd,lunchStart,lunchEnd] = getCalendarHours(calendar,day);
  const shifts = [];
  if (lunchStart) shifts.push({day,shift:'lunch',time:dailyCloseClockAt(day,lunchEnd),closing:lunchEnd});
  if (dinnerStart) shifts.push({day,shift:'dinner',time:dailyCloseClockAt(day,dinnerEnd),closing:dinnerEnd});
  return shifts;
}

async function dailyCloseRoute(request,env,url,headers) {
  if (!['/daily-close-settings','/daily-close-preview'].includes(url.pathname)) return null;
  const privateHeaders = {...headers,'Cache-Control':'private, no-store'};
  if (typeof env.REPORT_ADMIN_KEY!=='string' || env.REPORT_ADMIN_KEY.length<24) {
    return J({ok:false,erro:'Configure a chave de acesso do fechamento no Worker.'},503,privateHeaders);
  }
  if (!await calendarKeyMatches(env.REPORT_ADMIN_KEY,request.headers.get('X-Report-Admin-Key'))) {
    return J({ok:false,erro:'Chave de acesso do fechamento inválida.'},403,privateHeaders);
  }
  await dailyCloseDatabase(env.ORDER_DB);
  const db = env.ORDER_DB;
  const current = await readDailyCloseSettings(db);
  if (url.pathname==='/daily-close-preview' && request.method==='GET') {
    const now = new Date();
    const today = CALENDAR_DAYS.format(now);
    const day = url.searchParams.get('day') || today;
    const requestedShift = url.searchParams.get('shift');
    if (!calendarDate(day) || day>today || (requestedShift && !Object.hasOwn(dailyCloseShiftNames,requestedShift))) {
      return J({ok:false,erro:'Escolha hoje ou uma data anterior e um turno válido.'},400,privateHeaders);
    }
    const calendar = await readCalendar(db);
    const shifts = dailyCloseShifts(calendar,day);
    const preview = requestedShift ? shifts.find(entry=>entry.shift===requestedShift) :
      shifts.filter(entry=>entry.time<=now.getTime()).at(-1) || shifts[0];
    if (!preview) return J({ok:false,erro:'O calendário não tem esse turno aberto na data escolhida.'},400,privateHeaders);
    const stored = await db.prepare('SELECT report_json FROM daily_close_shift_reports WHERE service_day=? AND shift=?')
      .bind(day,preview.shift).first();
    if (!stored) { await initDb(env); await ensureOrdersSchema(env); }
    const report = stored ? JSON.parse(stored.report_json) : await buildDailyCloseReport(env,day,current.settings,
      {now,calendar,weather:await dailyCloseForecastWeather(env),close:preview});
    return J({ok:true,report,message:dailyCloseMessage(report,current.settings.recipientName)},200,privateHeaders);
  }
  if (url.pathname==='/daily-close-settings' && request.method==='GET') {
    return J({ok:true,settings:current.settings,status:await dailyCloseStatus(env,current.settings)},200,privateHeaders);
  }
  if (url.pathname!=='/daily-close-settings' || request.method!=='PUT') return J({ok:false,erro:'Método indisponível.'},405,privateHeaders);
  const raw = (await request.json().catch(()=>null))?.settings;
  const settings = normalizeDailyCloseSettings(raw);
  if (!settings) return J({ok:false,erro:'Revise os telefones com DDD, as autorizações, as metas e os ajustes de previsão.'},400,privateHeaders);
  const enabledAt = settings.enabled ? (current.settings.enabled ? current.enabledAt : Date.now()) : null;
  const parameters = [JSON.stringify(settings),enabledAt];
  const result = raw.revision===0
    ? await db.prepare('INSERT OR IGNORE INTO daily_close_settings(id,revision,config_json,enabled_at) VALUES(1,1,?,?)').bind(...parameters).run()
    : await db.prepare('UPDATE daily_close_settings SET revision=revision+1,config_json=?,enabled_at=? WHERE id=1 AND revision=?').bind(...parameters,raw.revision).run();
  if (result.meta?.changes!==1) return J({ok:false,erro:'Outra pessoa alterou o fechamento. Recarregue a configuração.'},409,privateHeaders);
  settings.revision = raw.revision+1;
  return J({ok:true,settings,status:await dailyCloseStatus(env,settings)},200,privateHeaders);
}

function dailyCloseDue(calendar,now) {
  const today = CALENDAR_DAYS.format(now);
  return [calendarAddDays(today,-1),today].flatMap(day=>dailyCloseShifts(calendar,day))
    .filter(entry=>entry.time<=now.getTime() && now.getTime()-entry.time<7_200_000);
}

async function dailyCloseSendShift(env, settings, close, recipient, report, timestamp) {
  const db = env.ORDER_DB;
  const id = await dailyCloseRecipientId(recipient.phone);
  const key = [close.day,close.shift,id];
  await db.prepare(`INSERT OR IGNORE INTO daily_close_shift_delivery(service_day,shift,recipient_id,state,updated_at)
    SELECT ?,?,?,'pending',? WHERE EXISTS (SELECT 1 FROM daily_close_settings WHERE id=1 AND revision=?)`)
    .bind(...key,timestamp,settings.revision).run();
  const entry = await db.prepare('SELECT * FROM daily_close_shift_delivery WHERE service_day=? AND shift=? AND recipient_id=?')
    .bind(...key).first();
  if (!entry) return;
  if (entry.state==='sending' && entry.updated_at<timestamp-180000) {
    await db.prepare(`UPDATE daily_close_shift_delivery SET state='uncertain',error='Envio interrompido sem confirmação da Meta.',updated_at=?
      WHERE service_day=? AND shift=? AND recipient_id=? AND state='sending' AND updated_at=?`)
      .bind(timestamp,...key,entry.updated_at).run();
    return;
  }
  if (!['pending','blocked'].includes(entry.state) || (entry.next_attempt_at||0)>timestamp) return;
  const whatsapp = whatsappConfig(env);
  const template = dailyCloseTemplate(env);
  if (!whatsapp || !template) {
    if (entry.state==='pending') await db.prepare(`UPDATE daily_close_shift_delivery SET state='blocked',updated_at=?,error=?
      WHERE service_day=? AND shift=? AND recipient_id=? AND state='pending'`)
      .bind(timestamp,'Configure o WhatsApp do hotel e o modelo aprovado pela Meta.',...key).run();
    return;
  }
  const claim = await db.prepare(`UPDATE daily_close_shift_delivery SET state='sending',attempts=attempts+1,updated_at=?,error=NULL
    WHERE service_day=? AND shift=? AND recipient_id=? AND state IN ('pending','blocked') AND COALESCE(next_attempt_at,0)<=?
      AND EXISTS (SELECT 1 FROM daily_close_settings WHERE id=1 AND revision=?)`).bind(timestamp,...key,timestamp,settings.revision).run();
  if (claim.meta?.changes!==1) return;
  const finish = (state,error=null,next=null,acceptedId=null) => db.prepare(`UPDATE daily_close_shift_delivery
    SET state=?,updated_at=?,error=?,next_attempt_at=?,accepted_id=? WHERE service_day=? AND shift=? AND recipient_id=? AND state='sending' AND updated_at=?`)
    .bind(state,Date.now(),error,next,acceptedId,...key,timestamp).run();

  const limits = [32,23,106,106,168,214,190];
  const fields = dailyCloseTemplateValues(report,recipient.name);
  const parameters = fields.map((value,index) => {
    const flat = String(value||'—').replace(/\s+/g,' ').trim() || '—';
    const letters = Array.from(flat);
    return {type:'text',text:letters.length>limits[index] ? letters.slice(0,limits[index]-1).join('')+'…' : flat};
  });
  let response;
  try {
    response = await fetch(whatsapp.url+'/messages',{method:'POST',signal:AbortSignal.timeout(12000),
      headers:{Authorization:'Bearer '+whatsapp.token,'Content-Type':'application/json'},
      body:JSON.stringify({messaging_product:'whatsapp',to:recipient.phone,type:'template',
        template:{name:template,language:{code:'pt_BR'},components:[{type:'body',parameters}]}})});
  } catch {
    await finish('uncertain','O WhatsApp não confirmou se recebeu o envio.');
    return;
  }
  const parsed = await response.json().catch(()=>null);
  const accepted = parsed?.messages?.[0]?.id;
  if (response.ok && accepted) await finish('accepted',null,null,String(accepted));
  else if (response.status===429 && entry.attempts<2) await finish('pending','Limite temporário no WhatsApp.',timestamp+60000);
  else if (response.ok || response.status>=500) await finish('uncertain','A Meta não confirmou o recebimento da mensagem.');
  else await finish('failed','A Meta recusou o envio. Confira o telefone e o modelo aprovado. HTTP '+response.status+'.');
}

async function processDailyClose(env) {
  if (!env.REPORT_ADMIN_KEY || !env.ORDER_DB) return;
  const db = env.ORDER_DB;
  await dailyCloseDatabase(db);
  const {settings,enabledAt} = await readDailyCloseSettings(db);
  const recipients = dailyCloseRecipients(settings);
  if (!settings.enabled || !recipients.length) return;
  const now = new Date();
  const calendar = await readCalendar(db);
  let weather;
  for (const close of dailyCloseDue(calendar,now)) {
    if (enabledAt>close.time) continue;
    const lookup = db.prepare('SELECT report_json FROM daily_close_shift_reports WHERE service_day=? AND shift=?')
      .bind(close.day,close.shift);
    let snapshot = await lookup.first();
    if (!snapshot) {
      await initDb(env);
      await ensureOrdersSchema(env);
      if (weather===undefined) weather = await dailyCloseForecastWeather(env);
      const report = await buildDailyCloseReport(env,close.day,settings,{now,calendar,weather,close});
      await db.prepare(`INSERT OR IGNORE INTO daily_close_shift_reports(service_day,shift,report_json)
        SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM daily_close_settings WHERE id=1 AND revision=?)`)
        .bind(close.day,close.shift,JSON.stringify(report),settings.revision).run();
      snapshot = await lookup.first();
    }
    if (!snapshot) continue;
    const legacy = close.shift===dailyCloseShifts(calendar,close.day).at(-1)?.shift
      ? await db.prepare('SELECT state FROM daily_close_reports WHERE service_day=?').bind(close.day).first() : null;
    const oldSendMayHaveHappened = ['sent','delivered','accepted','uncertain','sending'].includes(legacy?.state);
    const report = JSON.parse(snapshot.report_json);
    for (const recipient of recipients) {
      if (oldSendMayHaveHappened && recipient.phone===settings.recipientPhone) continue;
      await dailyCloseSendShift(env,settings,close,recipient,report,Date.now());
    }
  }
}

function scheduledPixRequired(order) {
  return Number(order?.scheduled_pix_required)===1;
}

function scheduledPixPending(order) {
  return scheduledPixRequired(order) && (order.payment_status!=='pago' || Number(order.payment_paid_cents||0)<Number(order.total_cents));
}

function scheduledPixRequiredResponse(headers) {
  return J({ok:false,code:'SCHEDULED_PIX_PENDING',erro:'Aguarde o Caixa confirmar o Pix integral do agendamento.'},409,headers);
}

function scheduledPixInvalid(message, headers, code='SCHEDULED_PIX_INVALID', status=400) {
  return J({ok:false,code,erro:message},status,headers);
}

function scheduledPixEditResponse(headers) {
  return scheduledPixInvalid('O agendamento já tem um Pix emitido. Confira o pedido com o Caixa antes de alterar itens.',headers,'SCHEDULED_PIX_EDIT',409);
}

function scheduledPixContact(value) {
  const cleaned=String(value??'').trim();
  const phone=cleaned.replace(/\D/g,'');
  if (!/^\+?[\d(). -]+$/.test(cleaned) || (cleaned.startsWith('+')&&phone.length<=11)
    || !/^(?:[1-9]\d{9,10}|55[1-9]\d{9,10})$/.test(phone)) return '';
  return phone.length>11 ? phone.slice(2) : phone;
}

async function prepareScheduledPix(body, headers) {
  if (!['Mesa','Balcao','Quarto','Retirada'].includes(body.destination?.type)) {
    return {response:scheduledPixInvalid('Escolha restaurante, balcão, quarto ou retirada para agendar.',headers,'SCHEDULED_DESTINATION')};
  }
  const contact=scheduledPixContact(body.customer?.phone);
  if (!contact) return {response:scheduledPixInvalid('Informe um telefone de contato válido com DDD para agendar.',headers,'SCHEDULED_PHONE')};
  if (!/^pix$/i.test(String(body.payment_method||'').trim())) {
    return {response:scheduledPixInvalid('Pedidos agendados devem ser pagos por Pix na hora do pedido.',headers,'SCHEDULED_PIX_REQUIRED')};
  }
  const requestId=String(body.scheduled_request_id||'').toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId)) {
    return {response:scheduledPixInvalid('Atualize o cardápio e tente novamente para gerar o Pix com segurança.',headers,'SCHEDULED_REQUEST_ID')};
  }
  const {items}=body;
  if (!Array.isArray(items) || !items.length || JSON.stringify(items).length>100000 || items.some(item=>
    !item || typeof item.name!=='string' || !item.name.trim() || !Number.isSafeInteger(item.quantity)||item.quantity<1
      || !Number.isSafeInteger(item.unit_amount)||item.unit_amount<1)) {
    return {response:scheduledPixInvalid('Confira os itens e os preços deste pedido antes de gerar o Pix.',headers)};
  }
  const subtotal=items.reduce((total,item)=>total+item.quantity*item.unit_amount,0);
  // A embalagem só existe para retirada, quarto e entrega. Mesa e balcão não cobram embalagem.
  const packaging=['Quarto','Retirada','Entrega'].includes(body.destination.type)
    ? items.reduce((total,item)=>total+(isKitchenItem(item)?item.quantity*200:0),0)
    : 0;
  const service=body.destination.type==='Quarto'?300:0;
  const total=subtotal+packaging+service;
  if (!Number.isSafeInteger(total) || total<1 || total>99999999999) {
    return {response:scheduledPixInvalid('O valor total do pedido está fora do limite para gerar o Pix.',headers)};
  }
  body.customer={...body.customer,phone:contact};
  body.payment_method='Pix';
  body.subtotal_cents=subtotal;
  body.freight_cents=packaging+service;
  body.total_cents=total;
  body.destination.meta={...(body.destination.meta||{}),packaging_cents:packaging,room_service_cents:service,delivery_fee_cents:0,whatsapp_status_opt_in:true,scheduled_pix_whatsapp:true};
  if (JSON.stringify(body.destination.meta).length>5000) {
    return {response:scheduledPixInvalid('Os dados do destino estão acima do limite deste pedido.',headers)};
  }
  const {name}=body.customer;
  const {day,time}=body.scheduled_for;
  const signature=JSON.stringify({day,time,contact,name,destination:body.destination,items,fiscal:body.fiscal});
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(signature)));
  return {requestId,hash:Array.from(digest,x=>x.toString(16).padStart(2,'0')).join('')};
}

function findScheduledPixOrder(db, requestId) {
  return db.prepare('SELECT * FROM orders WHERE scheduled_request_id=?').bind(requestId).first();
}

async function scheduledPixOrderResult(env, order, request, headers) {
  if (!order) throw Error('Não foi possível recuperar o pedido agendado.');
  if (order.scheduled_request_hash!==request.hash) {
    return scheduledPixInvalid('Este identificador já foi usado com outro pedido agendado.',headers,'SCHEDULED_REQUEST_CONFLICT',409);
  }
  if ((order.record_state||'active')!=='active' || order.payment_status==='parcial') {
    return scheduledPixInvalid('O pedido agendado mudou. Confira a situação com o restaurante.',headers,'SCHEDULED_PAYMENT_REVIEW',409);
  }
  const pending=scheduledPixPending(order);
  const metadata=parse(order.destination_meta_json||'{}');
  const payment={method:'Pix',status:pending?'pendente':'pago',amount_cents:order.total_cents,
    subtotal_cents:order.subtotal_cents,packaging_cents:metadata.packaging_cents??0,room_service_cents:metadata.room_service_cents??0,
    pix_code:null,qr_image:null};
  if (pending) {
    payment.pix_code=generatePixPayload(order.total_cents/100);
    const bytes=await seabraPixQrPng(payment.pix_code);
    let raw='';
    for (let index=0;index<bytes.length;index+=8192) raw+=String.fromCharCode(...bytes.subarray(index,index+8192));
    payment.qr_image='data:image/png;base64,'+btoa(raw);
  }
  const origin=O[order.origin_type];
  return J({ok:true,day:order.day,general_number:order.general_number,origin_number:order.origin_number,
    origin_type:order.origin_type,origin_code:order.origin_code,origin_label:origin[2],origin_color:origin[3],
    created_at_local:order.created_at_local,order_key:order.order_key,
    scheduled_for:{day:order.scheduled_day,time:order.scheduled_time},scheduled_pix_required:true,tracking_token:order.tracking_token||'',payment,
    whatsapp_start_ref:await createWhatsappOrderThread(env,order.order_key)},200,headers);
}

const ORDER_TRACKING_SETTING='order_tracking_settings';
const defaultOrderTrackingSettings=()=>({enabled:false,base_minutes:25,minutes_per_order:4});
async function readOrderTrackingSettings(db){
  await T({ORDER_DB:db});
  const saved=await db.prepare('SELECT value_json FROM app_settings WHERE setting_key=?').bind(ORDER_TRACKING_SETTING).first();
  const value=parse(saved?.value_json||'{}');
  return {...defaultOrderTrackingSettings(),...(value&&typeof value==='object'?value:{})};
}
async function orderTrackingRoute(request,env,url,headers){
  if(!['/order-tracking','/order-tracking-settings'].includes(url.pathname))return null;
  await initDb(env); await ensureOrdersSchema(env);
  if(url.pathname==='/order-tracking-settings'&&request.method==='GET')return J({ok:true,settings:await readOrderTrackingSettings(env.ORDER_DB)},200,headers);
  if(url.pathname==='/order-tracking-settings'&&['PATCH','POST'].includes(request.method)){
    const body=await request.json().catch(()=>({})),settings={enabled:body.enabled!==false,base_minutes:Math.min(120,Math.max(1,Number(body.base_minutes||25))),minutes_per_order:Math.min(30,Math.max(0,Number(body.minutes_per_order||4)))};
    await env.ORDER_DB.prepare('INSERT INTO app_settings(setting_key,value_json) VALUES(?,?) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json,updated_at_utc=CURRENT_TIMESTAMP').bind(ORDER_TRACKING_SETTING,JSON.stringify(settings)).run();
    return J({ok:true,settings},200,headers);
  }
  if(url.pathname==='/order-tracking'&&request.method==='GET'){
    const settings=await readOrderTrackingSettings(env.ORDER_DB);
    if(!settings.enabled)return J({ok:true,enabled:false},200,headers);
    const token=t(url.searchParams.get('token')||'',100).trim(),orderKey=t(url.searchParams.get('order_key')||'',120).trim();
    if(!token&&!orderKey)return J({ok:false,erro:'Identificador do pedido ausente.'},400,headers);
    const order=token?await env.ORDER_DB.prepare('SELECT * FROM orders WHERE tracking_token=? AND COALESCE(record_state,\'active\')=\'active\'').bind(token).first():await env.ORDER_DB.prepare('SELECT * FROM orders WHERE order_key=? AND COALESCE(record_state,\'active\')=\'active\'').bind(orderKey).first();
    if(!order)return J({ok:false,erro:'Pedido não encontrado.'},404,headers);
    const scheduled=Boolean(order.scheduled_day),status=String(order.production_status||'aguardando').toLocaleLowerCase('pt-BR'),ready=status==='pronto';
    const aheadSql=scheduled
      ? 'SELECT COUNT(*) n FROM orders WHERE day=? AND scheduled_day=? AND scheduled_time=? AND general_number<? AND COALESCE(record_state,\'active\')=\'active\' AND COALESCE(production_status,\'aguardando\')<>\'pronto\''
      : 'SELECT COUNT(*) n FROM orders WHERE day=? AND general_number<? AND COALESCE(record_state,\'active\')=\'active\' AND COALESCE(production_status,\'aguardando\')<>\'pronto\'';
    const ahead=scheduled?await env.ORDER_DB.prepare(aheadSql).bind(order.day,order.scheduled_day,order.scheduled_time,order.general_number).first():await env.ORDER_DB.prepare(aheadSql).bind(order.day,order.general_number).first();
    const ordersAhead=Math.max(0,Number(ahead?.n||0)),started=Boolean(order.production_started_at_utc||order.scheduled_started_at_utc),progress=ready?100:started?60:20,estimated=ready?0:Math.max(5,Number(settings.base_minutes||25)+ordersAhead*Number(settings.minutes_per_order||4));
    return J({ok:true,enabled:true,order_key:order.order_key,general_number:order.general_number,origin_code:order.origin_code,production_status:status,orders_ahead:ordersAhead,estimated_min:estimated,estimated_text:ready?'Pronto para entrega':estimated+' min aproximadamente',progress_percent:progress,ready,scheduled_for:scheduled?{day:order.scheduled_day,time:order.scheduled_time}:null,updated_at_utc:order.updated_at_utc||''},200,headers);
  }
  return null;
}

async function qrAccessRoute(request,env,url,headers){
  if(url.pathname!=="/qr-access"||request.method!=="POST")return null;
  await ensureQrSchema(env);
  const body=await request.json().catch(()=>({}));
  const accessId=t(body?.access_id||"",80).trim(),qrCode=t(body?.qr_code||"",80).trim(),origin=t(body?.access_origin||"",80).trim();
  if(!/^[A-Za-z0-9_-]{8,80}$/.test(accessId)||!/^[A-Za-z0-9_-]{1,80}$/.test(qrCode))return J({ok:false,erro:"Identificador do QR Code inválido."},400,headers);
  const now=B();
  await env.ORDER_DB.prepare(`INSERT INTO qr_accesses(access_id,qr_code,access_origin,accessed_day,accessed_time)
    VALUES(?,?,?,?,?) ON CONFLICT(access_id) DO UPDATE SET last_accessed_at_utc=CURRENT_TIMESTAMP,access_count=access_count+1,accessed_day=excluded.accessed_day,accessed_time=excluded.accessed_time`).bind(accessId,qrCode,origin,now.day,now.time).run();
  return J({ok:true,access_id:accessId},200,headers);
}

async function qrAnalyticsRoute(request,env,url,headers){
  if(url.pathname!=="/qr-analytics"||request.method!=="GET")return null;
  await ensureQrSchema(env); await ensureOrdersSchema(env);
  const today=B().day,validDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(String(value||""))?String(value):today;
  const start=validDate(url.searchParams.get("start")),end=validDate(url.searchParams.get("end")),filter=t(url.searchParams.get("qr_code")||"",80).trim();
  const accessStmt=filter
    ?env.ORDER_DB.prepare("SELECT * FROM qr_accesses WHERE accessed_day BETWEEN ? AND ? AND qr_code=? ORDER BY accessed_day DESC,accessed_time DESC").bind(start,end,filter)
    :env.ORDER_DB.prepare("SELECT * FROM qr_accesses WHERE accessed_day BETWEEN ? AND ? ORDER BY accessed_day DESC,accessed_time DESC").bind(start,end);
  const accessResult=await accessStmt.all();
  const accesses=accessResult.results||[];
  const orderResult=await env.ORDER_DB.prepare("SELECT * FROM orders WHERE day BETWEEN ? AND ? AND COALESCE(record_state,'active')='active' ORDER BY day DESC,general_number DESC LIMIT 10000").bind(start,end).all();
  const orders=[];
  for(const raw of (orderResult.results||[])){
    const meta=parse(raw.destination_meta_json||"{}");
    const qrCode=t(meta?.qr_code||"",80).trim();
    if(!qrCode|| (filter&&qrCode!==filter))continue;
    const items=parse(raw.items_json||"[]");
    orders.push({order_key:raw.order_key,general_number:raw.general_number,day:raw.day,created_at_local:raw.created_at_local,qr_code:qrCode,qr_access_id:t(meta?.qr_access_id||"",80),origin_type:raw.origin_type,origin_code:raw.origin_code,customer_name:raw.customer_name,total_cents:Number(raw.total_cents||0),payment_status:raw.payment_status,payment_method:raw.payment_method,items:Array.isArray(items)?items.map(item=>({name:t(item.name||"",120),quantity:Number(item.quantity||1),unit_amount:Number(item.unit_amount||0)})):[]});
  }
  const summary=new Map();
  const ensureSummary=code=>{if(!summary.has(code))summary.set(code,{qr_code:code,access_count:0,converted_accesses:0,order_count:0,revenue_cents:0});return summary.get(code)};
  const accessIdsByQr=new Map();
  for(const access of accesses){const item=ensureSummary(access.qr_code);item.access_count+=1;if(!accessIdsByQr.has(access.qr_code))accessIdsByQr.set(access.qr_code,new Set());accessIdsByQr.get(access.qr_code).add(access.access_id)}
  const converted=new Map();
  for(const order of orders){const item=ensureSummary(order.qr_code);item.order_count+=1;item.revenue_cents+=Number(order.total_cents||0);if(order.qr_access_id){if(!converted.has(order.qr_code))converted.set(order.qr_code,new Set());converted.get(order.qr_code).add(order.qr_access_id)}}
  const by_qr=[...summary.values()].map(item=>({...item,converted_accesses:converted.get(item.qr_code)?.size||0,conversion_rate:item.access_count?Math.round(((converted.get(item.qr_code)?.size||0)/item.access_count)*10000)/100:0})).sort((a,b)=>b.access_count-a.access_count||a.qr_code.localeCompare(b.qr_code));
  return J({ok:true,start,end,filter_qr_code:filter||null,accesses:{total:accesses.length,rows:accesses.map(x=>({access_id:x.access_id,qr_code:x.qr_code,access_origin:x.access_origin,day:x.accessed_day,time:x.accessed_time}))},summary:by_qr,orders},200,headers);
}

async function billingRoute(request,env,url,headers){
  if(!["/billing-companies","/billing-archive","/billing-report","/billing-settle","/billing-company-menu"].includes(url.pathname)&&!/^\/billing-companies(?:\/[^/]+){1,3}$/.test(url.pathname))return null;
  await ensureBillingSchema(env); await ensureOrdersSchema(env);
  if(url.pathname==="/billing-company-menu"&&request.method==="GET"){
    const companyKey=t(url.searchParams.get("company_key")||"",100).trim(),company=await env.ORDER_DB.prepare("SELECT * FROM billing_companies WHERE company_key=? AND active=1").bind(companyKey).first();
    if(!company)return J({ok:false,erro:"Empresa não encontrada ou inativa."},404,headers);
    return J({ok:true,company:{company_key:company.company_key,name:company.name,code:company.code,discount_enabled:Number(company.discount_enabled||0)===1,discount_percent:Number(company.discount_percent||0),discount_scope:company.discount_scope||"none",pricing_mode:company.pricing_mode||"none",fixed_meal_cents:Number(company.fixed_meal_cents||0),fixed_items:parse(company.fixed_items_json||"[]"),discount_items:parse(company.discount_items_json||"[]"),company_menu_enabled:Number(company.company_menu_enabled||0)===1}},200,headers);
  }
  if(url.pathname==="/billing-companies"&&request.method==="GET"){
    const result=await env.ORDER_DB.prepare("SELECT * FROM billing_companies WHERE active=1 ORDER BY name").all();
    const companies=[];
    for(const company of (result.results||[])){
      const employees=await env.ORDER_DB.prepare("SELECT * FROM billing_employees WHERE company_key=? ORDER BY active DESC,name").bind(company.company_key).all();
      companies.push({...company,discount_items:parse(company.discount_items_json||"[]"),fixed_items:parse(company.fixed_items_json||"[]"),company_menu_url:`${PRIMARY_ORIGIN}/?empresa=${encodeURIComponent(company.company_key)}`,employees:employees.results||[]});
    }
    return J({ok:true,companies},200,headers);
  }
  if(url.pathname==="/billing-archive"&&request.method==="GET"){
    const companies=await env.ORDER_DB.prepare("SELECT * FROM billing_company_archive ORDER BY archived_at_utc DESC,name").all();
    const employees=await env.ORDER_DB.prepare("SELECT * FROM billing_employee_archive ORDER BY archived_at_utc DESC,name").all();
    return J({ok:true,companies:companies.results||[],employees:employees.results||[]},200,headers);
  }
  if(url.pathname==="/billing-companies"&&request.method==="POST"){
    const body=await request.json().catch(()=>({})),name=t(body.name||"",160).trim(),cnpj=billingCnpj(body.cnpj),phone=t(body.phone||"",80).trim(),responsible=t(body.responsible||"",120).trim(),code=t(body.code||"",60).trim(),companyKey=t(body.company_key||"",100).trim()||billingKey("company"),discountEnabled=body.discount_enabled===true,discountPercent=Math.min(100,Math.max(0,Number(body.discount_percent||0))),discountScope=['all','selected'].includes(String(body.discount_scope||''))?String(body.discount_scope):'none',discountItems=Array.isArray(body.discount_items)?body.discount_items.map(x=>t(typeof x==='string'?x:x?.name||'',160).trim()).filter(Boolean).slice(0,500):[],pricingMode=['unit','meal'].includes(String(body.pricing_mode||''))?String(body.pricing_mode):'none',fixedMealCents=Math.max(0,c(body.fixed_meal_cents||0)),fixedItems=Array.isArray(body.fixed_items)?body.fixed_items.map(x=>({name:t(x?.name||'',160).trim(),price_cents:Math.max(0,c(x?.price_cents||0)),exclusive:x?.exclusive===true})).filter(x=>x.name&&x.price_cents>0).slice(0,500):[],companyMenuEnabled=body.company_menu_enabled===true;
    if(name.length<2||cnpj.length!==14||code.length<1)return J({ok:false,erro:"Informe nome, CNPJ com 14 dígitos e código da empresa."},400,headers);
    try{
      await env.ORDER_DB.prepare(`INSERT INTO billing_companies(company_key,name,cnpj,phone,responsible,code,discount_enabled,discount_percent,discount_scope,discount_items_json,pricing_mode,fixed_meal_cents,fixed_items_json,company_menu_enabled,active)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(company_key) DO UPDATE SET name=excluded.name,cnpj=excluded.cnpj,phone=excluded.phone,responsible=excluded.responsible,code=excluded.code,discount_enabled=excluded.discount_enabled,discount_percent=excluded.discount_percent,discount_scope=excluded.discount_scope,discount_items_json=excluded.discount_items_json,pricing_mode=excluded.pricing_mode,fixed_meal_cents=excluded.fixed_meal_cents,fixed_items_json=excluded.fixed_items_json,company_menu_enabled=excluded.company_menu_enabled,active=excluded.active,updated_at_utc=CURRENT_TIMESTAMP`).bind(companyKey,name,cnpj,phone,responsible,code,discountEnabled?1:0,discountPercent,discountScope,JSON.stringify(discountItems),pricingMode,fixedMealCents,JSON.stringify(fixedItems),companyMenuEnabled?1:0,body.active===false?0:1).run();
      const company=await env.ORDER_DB.prepare("SELECT * FROM billing_companies WHERE company_key=?").bind(companyKey).first();
      return J({ok:true,company},200,headers);
    }catch(error){return J({ok:false,erro:"Não foi possível salvar a empresa. Confira se o CNPJ e o código já não estão cadastrados."},409,headers)}
  }
  const employeeMatch=url.pathname.match(/^\/billing-companies\/([^/]+)\/employees$/);
  const companyDeleteMatch=url.pathname.match(/^\/billing-companies\/([^/]+)$/);
  if(companyDeleteMatch&&request.method==="DELETE"){
    const companyKey=decodeURIComponent(companyDeleteMatch[1]);
    const company=await env.ORDER_DB.prepare("SELECT * FROM billing_companies WHERE company_key=? AND active=1").bind(companyKey).first();
    if(!company)return J({ok:false,erro:"Empresa não encontrada ou já excluída."},404,headers);
    const open=await env.ORDER_DB.prepare("SELECT COUNT(*) n FROM orders WHERE billing_company_key=? AND billing_status IN ('aberto','parcial') AND COALESCE(record_state,'active')='active'").bind(companyKey).first();
    if(Number(open?.n||0)>0)return J({ok:false,erro:"Não exclua uma empresa com faturamentos em aberto. Quite os faturamentos primeiro."},409,headers);
    const employees=await env.ORDER_DB.prepare("SELECT * FROM billing_employees WHERE company_key=? AND active=1").bind(companyKey).all();
    const writes=[env.ORDER_DB.prepare("INSERT INTO billing_company_archive(archive_key,company_key,name,cnpj,phone,responsible,code,action) VALUES(?,?,?,?,?,?,?,?)").bind(billingKey("company-archive"),company.company_key,company.name,company.cnpj,company.phone||"",company.responsible||"",company.code,"excluida")];
    for(const employee of (employees.results||[]))writes.push(env.ORDER_DB.prepare("INSERT INTO billing_employee_archive(archive_key,employee_key,company_key,name,code,action) VALUES(?,?,?,?,?,?)").bind(billingKey("employee-archive"),employee.employee_key,employee.company_key,employee.name,employee.code,"excluido"));
    writes.push(env.ORDER_DB.prepare("UPDATE billing_companies SET active=0,updated_at_utc=CURRENT_TIMESTAMP WHERE company_key=? AND active=1").bind(companyKey));
    writes.push(env.ORDER_DB.prepare("UPDATE billing_employees SET active=0,updated_at_utc=CURRENT_TIMESTAMP WHERE company_key=?").bind(companyKey));
    await env.ORDER_DB.batch(writes);
    return J({ok:true,deleted:true,company_key:companyKey},200,headers);
  }
  if(employeeMatch&&request.method==="POST"){
    const companyKey=decodeURIComponent(employeeMatch[1]),body=await request.json().catch(()=>({})),name=t(body.name||"",120).trim(),code=t(body.code||"",60).trim(),employeeKey=t(body.employee_key||"",100).trim()||billingKey("employee");
    const company=await env.ORDER_DB.prepare("SELECT company_key FROM billing_companies WHERE company_key=? AND active=1").bind(companyKey).first();
    if(!company)return J({ok:false,erro:"Empresa não encontrada ou inativa."},404,headers);
    if(name.length<2||!code)return J({ok:false,erro:"Informe nome e código do empregado."},400,headers);
    await env.ORDER_DB.prepare(`INSERT INTO billing_employees(employee_key,company_key,name,code,active) VALUES(?,?,?,?,?)
      ON CONFLICT(employee_key) DO UPDATE SET company_key=excluded.company_key,name=excluded.name,code=excluded.code,active=excluded.active,updated_at_utc=CURRENT_TIMESTAMP`).bind(employeeKey,companyKey,name,code,body.active===false?0:1).run();
    const employee=await env.ORDER_DB.prepare("SELECT * FROM billing_employees WHERE employee_key=?").bind(employeeKey).first();
    return J({ok:true,employee},200,headers);
  }
  const employeeDeleteMatch=url.pathname.match(/^\/billing-companies\/([^/]+)\/employees\/([^/]+)$/);
  if(employeeDeleteMatch&&request.method==="DELETE"){
    const companyKey=decodeURIComponent(employeeDeleteMatch[1]),employeeKey=decodeURIComponent(employeeDeleteMatch[2]);
    const employee=await env.ORDER_DB.prepare("SELECT * FROM billing_employees WHERE employee_key=? AND company_key=? AND active=1").bind(employeeKey,companyKey).first();
    if(!employee)return J({ok:false,erro:"Empregado não encontrado ou já excluído."},404,headers);
    const open=await env.ORDER_DB.prepare("SELECT COUNT(*) n FROM orders WHERE billing_employee_key=? AND billing_status IN ('aberto','parcial') AND COALESCE(record_state,'active')='active'").bind(employeeKey).first();
    if(Number(open?.n||0)>0)return J({ok:false,erro:"Não exclua um empregado com faturamentos em aberto. Quite os faturamentos primeiro."},409,headers);
    await env.ORDER_DB.batch([
      env.ORDER_DB.prepare("INSERT INTO billing_employee_archive(archive_key,employee_key,company_key,name,code,action) VALUES(?,?,?,?,?,?)").bind(billingKey("employee-archive"),employee.employee_key,employee.company_key,employee.name,employee.code,"excluido"),
      env.ORDER_DB.prepare("UPDATE billing_employees SET active=0,updated_at_utc=CURRENT_TIMESTAMP WHERE employee_key=? AND company_key=? AND active=1").bind(employeeKey,companyKey)
    ]);
    return J({ok:true,deleted:true,employee_key:employeeKey},200,headers);
  }
  if(url.pathname==="/billing-report"&&request.method==="GET"){
    const status=t(url.searchParams.get("status")||"aberto",20).trim(),companyKey=t(url.searchParams.get("company_key")||"",100).trim(),employeeKey=t(url.searchParams.get("employee_key")||"",100).trim(),cnpj=billingCnpj(url.searchParams.get("cnpj")||""),start=url.searchParams.get("start"),end=url.searchParams.get("end"),where=["COALESCE(o.record_state,'active')='active'","COALESCE(o.billing_status,'nao_faturado')<>'nao_faturado'"],args=[];
    if(status==="pendentes") where.push("COALESCE(o.billing_status,'nao_faturado') IN ('aberto','parcial')");
    else if(status!=="todos") {where.push("COALESCE(o.billing_status,'nao_faturado')=?");args.push(status||"aberto")}
    if(companyKey){where.push("o.billing_company_key=?");args.push(companyKey)}
    if(employeeKey){where.push("o.billing_employee_key=?");args.push(employeeKey)}
    if(cnpj){where.push("o.billing_company_cnpj=?");args.push(cnpj)}
    if(/^\d{4}-\d{2}-\d{2}$/.test(String(start||""))){where.push("o.day>=?");args.push(start)}
    if(/^\d{4}-\d{2}-\d{2}$/.test(String(end||""))){where.push("o.day<=?");args.push(end)}
    const result=await env.ORDER_DB.prepare("SELECT o.* FROM orders o WHERE "+where.join(" AND ")+" ORDER BY o.day DESC,o.general_number DESC LIMIT 10000").bind(...args).all();
    const sourceRows=result.results||[],keys=sourceRows.map(order=>order.order_key),ledger=keys.length?await env.ORDER_DB.prepare("SELECT * FROM billing_settlements WHERE order_key IN (SELECT value FROM json_each(?)) ORDER BY settled_at_utc DESC").bind(JSON.stringify(keys)).all():{results:[]},byOrder=new Map();
    for(const payment of (ledger.results||[])){if(!byOrder.has(payment.order_key))byOrder.set(payment.order_key,[]);byOrder.get(payment.order_key).push(payment)}
    const rows=sourceRows.map(order=>{const payments=byOrder.get(order.order_key)||[],ledgerTotal=payments.reduce((sum,payment)=>sum+Number(payment.amount_cents||0),0),received=Math.max(Number(order.billing_received_cents||0),ledgerTotal),agreedTotal=Number(order.billing_total_cents||0)||Number(order.total_cents||0);return {order_key:order.order_key,general_number:order.general_number,day:order.day,created_at_local:order.created_at_local,company_key:order.billing_company_key,company_name:order.billing_company_name,company_cnpj:order.billing_company_cnpj,employee_key:order.billing_employee_key,employee_name:order.billing_employee_name,employee_code:order.billing_employee_code,total_cents:agreedTotal,original_total_cents:Number(order.total_cents||0),discount_cents:Number(order.billing_discount_cents||0),pricing_mode:order.billing_pricing_mode||'none',received_cents:received,balance_cents:Math.max(0,agreedTotal-received),paid_cents:received,status:order.billing_status,payment_method:order.payment_method,customer_name:order.customer_name,payments:payments.map(payment=>({settlement_key:payment.settlement_key,amount_cents:Number(payment.amount_cents||0),payment_method:payment.payment_method||'',settled_at_utc:payment.settled_at_utc,settled_by:payment.settled_by,note:payment.note,fiscal_status:payment.fiscal_status}))}});
    return J({ok:true,rows,total_cents:rows.reduce((sum,row)=>sum+row.total_cents,0),received_cents:rows.reduce((sum,row)=>sum+row.received_cents,0),balance_cents:rows.reduce((sum,row)=>sum+row.balance_cents,0),count:rows.length},200,headers);
  }
  if(url.pathname==="/billing-settle"&&request.method==="POST"){
    const body=await request.json().catch(()=>({})),keys=[...new Set((Array.isArray(body.order_keys)?body.order_keys:[]).map(x=>t(x,120).trim()).filter(Boolean))],responsible=t(body.responsible_name||"Caixa",120).trim()||"Caixa",note=t(body.note||"",500).trim(),method=t(body.payment_method||"Dinheiro",80).trim()||"Dinheiro",fiscalRequested=body.fiscal_requested===true,fiscalData=body.fiscal_data&&typeof body.fiscal_data==="object"&&!Array.isArray(body.fiscal_data)?body.fiscal_data:{};
    if(!keys.length)return J({ok:false,erro:"Selecione ao menos um faturamento para quitar."},400,headers);
    const found=await env.ORDER_DB.prepare("SELECT * FROM orders WHERE order_key IN (SELECT value FROM json_each(?))").bind(JSON.stringify(keys)).all(),rows=found.results||[];
    if(rows.length!==keys.length||rows.some(row=>!['aberto','parcial'].includes(String(row.billing_status||''))))return J({ok:false,erro:"Um dos faturamentos selecionados não está aberto ou parcial. Atualize o relatório."},409,headers);
    if(body.amount_cents!=null&&keys.length!==1)return J({ok:false,erro:"Para recebimento parcial, selecione apenas um faturamento."},400,headers);
    const ledger=await env.ORDER_DB.prepare("SELECT * FROM billing_settlements WHERE order_key IN (SELECT value FROM json_each(?))").bind(JSON.stringify(keys)).all(),ledgerByOrder=new Map();
    for(const payment of (ledger.results||[])){if(!ledgerByOrder.has(payment.order_key))ledgerByOrder.set(payment.order_key,[]);ledgerByOrder.get(payment.order_key).push(payment)}
    const requested=new Map();
    for(const payment of (Array.isArray(body.payments)?body.payments:[])){const key=t(payment.order_key||"",120).trim();if(keys.includes(key))requested.set(key,c(payment.amount_cents))}
    if(body.amount_cents!=null)requested.set(keys[0],c(body.amount_cents));
    const paymentDateUtc=actionDateUtc(body.payment_date||B().day,"data do recebimento"),now=paymentDateUtc.replace("T"," ").slice(0,19),registeredAtUtc=new Date().toISOString(),writes=[],settled=[];
    for(const row of rows){
      const agreedTotal=Number(row.billing_total_cents||0)||Number(row.total_cents||0),previous=Math.max(Number(row.billing_received_cents||0),(ledgerByOrder.get(row.order_key)||[]).reduce((sum,payment)=>sum+Number(payment.amount_cents||0),0)),balance=Math.max(0,agreedTotal-previous),amount=requested.has(row.order_key)?requested.get(row.order_key):balance;
      if(!Number.isSafeInteger(amount)||amount<=0||amount>balance)return J({ok:false,erro:"O valor recebido deve ser maior que zero e não pode ultrapassar o saldo do faturamento."},400,headers);
      // Compatibilidade do relatório legado: status=received>=Number(row.total_cents||0)?"quitado":"parcial". A baixa atual usa o total acordado, que já considera desconto/preço empresarial.
      const received=previous+amount,status=received>=agreedTotal?"quitado":"parcial",allocations=parse(row.payment_allocations_json||"[]");
      allocations.push({payment_id:"F"+(allocations.length+1),sequence:allocations.length+1,billing_settlement:true,created_at_utc:paymentDateUtc,registered_at_utc:registeredAtUtc,payment_date:paymentDateUtc.slice(0,10),payment_method:method,items:[],amount_cents:amount,extra_cents:0,fiscal_requested:fiscalRequested,fiscal_status:fiscalRequested?"solicitada":"nao_solicitada",fiscal_data:fiscalData});
      writes.push(env.ORDER_DB.prepare("UPDATE orders SET payment_allocations_json=?,billing_received_cents=?,billing_status=?,billing_settled_at_utc=?,billing_settled_by=?,billing_settlement_note=?,updated_at_utc=CURRENT_TIMESTAMP WHERE order_key=? AND billing_status IN ('aberto','parcial')").bind(JSON.stringify(allocations),received,status,now,responsible,note,row.order_key));
      writes.push(env.ORDER_DB.prepare("INSERT INTO billing_settlements(settlement_key,order_key,company_key,employee_key,amount_cents,settled_at_utc,settled_by,note,payment_method,fiscal_requested,fiscal_status,fiscal_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").bind(billingKey("settle"),row.order_key,row.billing_company_key,row.billing_employee_key,amount,now,responsible,note,method,fiscalRequested?1:0,fiscalRequested?"solicitada":"nao_solicitada",JSON.stringify(fiscalData)));
      settled.push({order_key:row.order_key,amount_cents:amount,status,balance_cents:Math.max(0,agreedTotal-received)});
    }
    await env.ORDER_DB.batch(writes);
    return J({ok:true,settled_count:settled.length,settled_cents:settled.reduce((sum,row)=>sum+row.amount_cents,0),settled},200,headers);
  }
  return null;
}

const seabraWorker={async fetch(q,e,ctx){let u=new URL(q.url),o=q.headers.get("Origin"),h={"Access-Control-Allow-Origin":corsOrigin(o),"Access-Control-Allow-Methods":"GET, POST, PUT, PATCH, DELETE, OPTIONS","Access-Control-Allow-Headers":"Content-Type, Authorization, X-Calendar-Key, X-Pix-Cash-Key, X-Report-Admin-Key","Vary":"Origin","Cache-Control":"no-store"};if(q.method==="OPTIONS")return new Response(null,{status:204,headers:h});
 const frontendHost=!u.hostname.toLowerCase().includes("pagbanktoken");
 const staticPage=u.pathname==="/"||u.pathname==="/index.html"||u.pathname==="/painel"||u.pathname==="/painel/"||u.pathname==="/painel/index.html"||u.pathname==="/painel.html";
 const staticFile=/\.(?:html?|css|js|json|png|jpe?g|webp|gif|svg|ico|txt|woff2?)$/i.test(u.pathname);
 if(e.ASSETS&&frontendHost&&(staticPage||staticFile)&&["GET","HEAD"].includes(q.method)){
   const assetPath=u.pathname==="/"?"/index.html":(u.pathname==="/painel"||u.pathname==="/painel/"?"/painel/index.html":u.pathname);
   return e.ASSETS.fetch(new Request(new URL(assetPath,u.origin),q));
 }
 if(u.pathname==="/payment-methods"&&q.method==="GET")return J({ok:true,pix:true,card:Boolean(e.PAGBANK_TOKEN),card_confirmation:'pagbank_webhook'},200,h);
 try{
 const skewerSettingsResponse=await f124SkewerRoute(q,e,u,h);
 if(skewerSettingsResponse)return skewerSettingsResponse;
 const closeoutResponse=await dailyCloseRoute(q,e,u,h);
 if(closeoutResponse)return closeoutResponse;
 if(u.pathname==="/pix-operacao"&&q.method==="GET")return J({ok:true,automatic:e.SEABRA_PIX_AUTOMATICO==="pagbank"&&!!e.PAGBANK_TOKEN,whatsapp:whatsappServiceConfigured(e)},200,h);
 if(u.pathname==="/whatsapp-webhook")return await whatsappReceiptWebhook(q,e,u,h,ctx);
 const scheduledSettings=await scheduledSettingsRoute(q,e,u,h);
 if(scheduledSettings)return scheduledSettings;
 const calendarResponse=await serviceCalendarRoute(q,e,u.pathname,h);
 if(calendarResponse) return calendarResponse;
 if(u.pathname==="/diagnostico"&&q.method==="GET"){
   try{
     if(!e.ORDER_DB)throw Error("Binding ORDER_DB nao configurado.");
     let teste=await e.ORDER_DB.prepare("SELECT 1 AS teste").first();
     let tables=await e.ORDER_DB.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all();
     let cols=await e.ORDER_DB.prepare("PRAGMA table_info(orders)").all();
     return J({
       ok:true,versao:"GAMA F124",worker:"Funcionando",order_db:"Funcionando",teste_sql:teste?.teste||1,
       init_stage:INIT_STAGE,
       tabelas:(tables.results||[]).map(x=>x.name),
       orders_colunas:(cols.results||[]).map(x=>x.name)
     },200,h)
   }catch(err){
     return J({ok:false,versao:"GAMA F124",init_stage:INIT_STAGE,erro:String(err&&err.message||err)},500,h)
   }
 }
 if(u.pathname==="/diagnostico-modulos"&&q.method==="GET"){
   let result={ok:true,versao:"GAMA F124",ficha_tecnica:{ok:false},gestao_pessoas:{ok:false}};
   try{
     await ensureRecipeSchema(e);
     let r=await e.ORDER_DB.prepare("SELECT COUNT(*) n FROM technical_recipes").first();
     result.ficha_tecnica={ok:true,fichas:Number(r?.n||0)}
   }catch(err){result.ok=false;result.ficha_tecnica={ok:false,erro:String(err&&err.message||err)}}
   try{
     await ensurePeopleDefaults(e);
     let p=await e.ORDER_DB.prepare("SELECT COUNT(*) n FROM staff_people").first();
     let tsk=await e.ORDER_DB.prepare("SELECT COUNT(*) n FROM staff_people_tasks").first();
     result.gestao_pessoas={ok:true,colaboradores:Number(p?.n||0),atividades:Number(tsk?.n||0)}
   }catch(err){result.ok=false;result.gestao_pessoas={ok:false,erro:String(err&&err.message||err)}}
   return J(result,result.ok?200:500,h)
 }
if(u.pathname==="/"&&q.method==="GET")return J({ok:true,servico:"Seabra Restaurante - GAMA F124",status:"Worker funcionando",db_init:"lazy-feature",schema:"gama_F100",revisado:true},200,h);try{
   await initDb(e);
   if(!u.pathname.startsWith("/technical-recipes")&&!u.pathname.startsWith("/market-")&&!u.pathname.startsWith("/people-management")&&!u.pathname.startsWith("/cash-items")&&!u.pathname.startsWith("/weather-forecast")&&u.pathname!=="/menu-extra-portions"){
     await ensureOrdersSchema(e);
   }
 }catch(z){return J({ok:false,versao:"GAMA F124",etapa:INIT_STAGE,erro:String(z&&z.message||z)},500,h)}

 const qrAccessResponse=await qrAccessRoute(q,e,u,h);
 if(qrAccessResponse)return qrAccessResponse;
 const orderTrackingResponse=await orderTrackingRoute(q,e,u,h);
 if(orderTrackingResponse)return orderTrackingResponse;
 const qrAnalyticsResponse=await qrAnalyticsRoute(q,e,u,h);
 if(qrAnalyticsResponse)return qrAnalyticsResponse;
 const billingResponse=await billingRoute(q,e,u,h);
 if(billingResponse)return billingResponse;

 if(u.pathname==="/weather-forecast"&&q.method==="GET"){
   const lat="-12.2667",lon="-38.9667",
     httpsUrl=`https://servicos.cptec.inpe.br/XML/cidade/7dias/${lat}/${lon}/previsaoLatLon.xml`,
     httpUrl=`http://servicos.cptec.inpe.br/XML/cidade/7dias/${lat}/${lon}/previsaoLatLon.xml`,
     force=u.searchParams.get("refresh")==="1";
   try{
     let rr=null;
     try{
       rr=await fetch(httpsUrl,{signal:q.signal,headers:{"Accept":"application/xml,text/xml,*/*","User-Agent":"SeabraRestaurante/1.0"},cf:{cacheEverything:true,cacheTtl:force?0:1800}})
     }catch(_){}
     if(!rr||!rr.ok){
       rr=await fetch(httpUrl,{signal:q.signal,headers:{"Accept":"application/xml,text/xml,*/*","User-Agent":"SeabraRestaurante/1.0"},cf:{cacheEverything:true,cacheTtl:force?0:1800}})
     }
     if(!rr.ok)throw Error("CPTEC/INPE respondeu HTTP "+rr.status);
     let xml=await rr.text(),wx=wxParseCptec(xml);
     if(!wx.days.length)throw Error("CPTEC/INPE não retornou dias de previsão.");
     let payload={
       ok:true,official:true,stale:false,source:"CPTEC/INPE",
       source_url:"https://www7.cptec.inpe.br/",
       source_service:"https://servicos.cptec.inpe.br/XML/",
       alerts_source:"INMET",alerts_url:"https://alertas2.inmet.gov.br/",
       city:wx.name||"Feira de Santana",state:wx.uf||"BA",
       updated_at:wx.updated||null,fetched_at:new Date().toISOString(),
       days:wx.days.slice(0,7)
     };
     await e.ORDER_DB.prepare("INSERT INTO app_settings(setting_key,value_json,updated_at_utc) VALUES('weather_forecast_cache',?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json,updated_at_utc=CURRENT_TIMESTAMP").bind(JSON.stringify(payload)).run();
     return J(payload,200,h)
   }catch(err){
     let cached=await e.ORDER_DB.prepare("SELECT value_json,updated_at_utc FROM app_settings WHERE setting_key='weather_forecast_cache'").first().catch(()=>null);
     if(cached?.value_json){
       let p=parse(cached.value_json||"{}");
       p.ok=true;p.stale=true;p.cache_updated_at=cached.updated_at_utc;
       p.warning="Fonte oficial temporariamente indisponível; exibindo a última previsão salva.";
       return J(p,200,h)
     }
     return J({ok:false,erro:"Não foi possível consultar o CPTEC/INPE neste momento.",detalhe:String(err&&err.message||err)},503,h)
   }
 }


 if(u.pathname==="/menu-extra-portions"){
    const keys=["feijao_tropeiro_cents","feijao_caldo_cents"];
   const isPrice=value=>Number.isSafeInteger(value)&&value>0;
   if(q.method==="GET"){
     const setting=await e.ORDER_DB.prepare("SELECT value_json FROM app_settings WHERE setting_key='menu_extra_portions'").first();
     const saved=parse(setting?.value_json||"{}");
     const prices=Object.fromEntries(keys.map(key=>[key,isPrice(saved?.[key])?saved[key]:null]));
     return J({ok:true,prices},200,h);
   }
   if(q.method==="PUT"){
     const body=await q.json().catch(()=>null);
     const supplied=body?.prices;
     if(!supplied||typeof supplied!=="object"||Array.isArray(supplied)||keys.some(key=>supplied[key]!==null&&!isPrice(supplied[key]))){
       return J({ok:false,erro:"Informe os preços das três porções em centavos positivos ou deixe em branco."},400,h);
     }
     const prices=Object.fromEntries(keys.map(key=>[key,supplied[key]]));
     await e.ORDER_DB.prepare("INSERT INTO app_settings(setting_key,value_json,updated_at_utc) VALUES('menu_extra_portions',?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json,updated_at_utc=CURRENT_TIMESTAMP").bind(JSON.stringify(prices)).run();
     return J({ok:true,prices},200,h);
   }
   return J({ok:false,erro:"Método não permitido para os preços dos extras."},405,h);
 }

 if(u.pathname==="/lanche-prices"){
   const keys=['pao_com_ovo_cents','pao_com_queijo_e_ovo_cents'];
   const isPrice=value=>Number.isSafeInteger(value)&&value>0;
   if(q.method==="GET"){
     const setting=await e.ORDER_DB.prepare("SELECT value_json FROM app_settings WHERE setting_key='lanche_prices'").first();
     const saved=parse(setting?.value_json||"{}");
     const prices=Object.fromEntries(keys.map(key=>[key,isPrice(saved?.[key])?saved[key]:null]));
     return J({ok:true,prices},200,h);
   }
   if(q.method==="PUT"){
     const body=await q.json().catch(()=>null),supplied=body?.prices;
     if(!supplied||typeof supplied!=="object"||Array.isArray(supplied)||keys.some(key=>supplied[key]!==null&&!isPrice(supplied[key])))return J({ok:false,erro:"Informe valores positivos em centavos ou deixe os campos em branco."},400,h);
     const prices=Object.fromEntries(keys.map(key=>[key,supplied[key]]));
     await e.ORDER_DB.prepare("INSERT INTO app_settings(setting_key,value_json,updated_at_utc) VALUES('lanche_prices',?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json,updated_at_utc=CURRENT_TIMESTAMP").bind(JSON.stringify(prices)).run();
     return J({ok:true,prices},200,h);
   }
   return J({ok:false,erro:"Método não permitido para os preços dos lanches."},405,h);
 }

 if(u.pathname==="/menu-availability"&&q.method==="GET"){
   let x=await e.ORDER_DB.prepare("SELECT value_json FROM app_settings WHERE setting_key='menu_availability'").first(),
       v=parse(x?.value_json||"{}");
   if(!v||Array.isArray(v)||typeof v!=="object")v={};
    if(!Object.hasOwn(v,"Salada Tomate e Alface") && Object.hasOwn(v,'Salada de alface com tomate')) v["Salada Tomate e Alface"]=v['Salada de alface com tomate'];
    if(!Object.hasOwn(v,"Salada Tomate e Alface") && Object.hasOwn(v,'Vinagrete')) v["Salada Tomate e Alface"]=v.Vinagrete;
    delete v.Vinagrete;delete v['Salada de alface com tomate'];delete v['Salada de tomate'];
   return J({ok:true,items:v},200,h)
 }
 if(u.pathname==="/menu-availability"&&q.method==="PATCH"){
   let b=await q.json().catch(()=>({})),raw=b.items&&typeof b.items==="object"&&!Array.isArray(b.items)?b.items:{},v={};
    for(const [name,available] of Object.entries(raw)){let n=t(name,120).trim();if(n==='Salada de tomate')continue;if(n==='Vinagrete'||n==='Salada de alface com tomate')n='Salada Tomate e Alface';if(n)v[n]=available!==false}
   await e.ORDER_DB.prepare("INSERT INTO app_settings(setting_key,value_json,updated_at_utc) VALUES('menu_availability',?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json,updated_at_utc=CURRENT_TIMESTAMP").bind(JSON.stringify(v)).run();
   return J({ok:true,items:v},200,h)
 }

 if(u.pathname==="/daily-special"&&q.method==="GET"){
   let x=await e.ORDER_DB.prepare("SELECT value_json FROM app_settings WHERE setting_key='daily_specials'").first(),cfg=parse(x?.value_json||"{}");
   if(!Array.isArray(cfg.items)){
     let old=await e.ORDER_DB.prepare("SELECT value_json FROM app_settings WHERE setting_key='daily_special'").first(),s=parse(old?.value_json||"{}");
     cfg={enabled:s.enabled!==false,items:s&&s.name?[s]:[]}
   }
    const currentText=value=>typeof value==='string'?value.replace(/\bvinagrete\b/gi,"Salada Tomate e Alface"):value;
   cfg.items=cfg.items.map(item=>item && typeof item==='object'?{...item,name:currentText(item.name),description:currentText(item.description),
     image:String(item.image||'').endsWith("img_030_76b73cb1e9dfbb3e.jpg")?"img_050_salada_alface_tomate.png":item.image}:item);
   return J({ok:true,special:cfg.items?.[0]||{},specials:cfg},200,h)
 }
 if(u.pathname==="/daily-special"&&q.method==="PATCH"){
   let b=await q.json(),raw=Array.isArray(b.items)?b.items:[b],items=raw.slice(0,5).map((x,idx)=>({
     enabled:x.enabled!==false,
     name:t(x.name||"",120),
     description:t(x.description||"",500),
     price:Number(x.price||0),
     image:String(x.image||"").slice(0,900000),
     week_label:t(x.week_label||"Prato do dia",100),
     custom:x.custom===true,
     position:idx+1
   })).filter(x=>x.name);
   let cfg={enabled:b.enabled!==false,items};
   await e.ORDER_DB.prepare("INSERT INTO app_settings(setting_key,value_json,updated_at_utc) VALUES('daily_specials',?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json,updated_at_utc=CURRENT_TIMESTAMP").bind(JSON.stringify(cfg)).run();
   return J({ok:true,special:items[0]||{},specials:cfg},200,h)
 }

 if(u.pathname==="/sales-champions"&&q.method==="GET"){await ensureOrdersSchema(e);await ensureCashSchema(e);
   let cx=await e.ORDER_DB.prepare("SELECT value_json FROM app_settings WHERE setting_key='sales_champions_config'").first(),
       cfg=parse(cx?.value_json||'{"enabled":true,"title":"Campeões de venda"}');
   if(cfg.enabled===false)return J({ok:true,enabled:false,champions:[]},200,h);

   const norm=s=>String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
   let cr=await e.ORDER_DB.prepare("SELECT name FROM cash_items").all(),
       merch=new Set((cr.results||[]).map(x=>norm(x.name))),
       banned=["agua","refrigerante","coca","pepsi","guarana","suco","sumo","cafe","heineken","cerveja","energetico","shake",
               "ovo","batata frita","salada de alface com tomate","vinagrete","tomate","arroz","feijao","cocada","pe de moleque","escova","pasta de dente",
               "carregador","cabo","bala","sabonete","agua de coco"],
       rows=await e.ORDER_DB.prepare("SELECT items_json,origin_type FROM orders WHERE COALESCE(record_state,'active')='active' AND payment_status='pago'").all(),
       totals={};

   for(const r of (rows.results||[])){
     if(String(r.origin_type||"")==="Balcao")continue;
     for(const it of parse(r.items_json||"[]")){
       let name=t(it.name||"",120),n=norm(name);
       if(!name||merch.has(n)||banned.some(x=>n.includes(x)))continue;
       let q=Math.max(1,Number(it.quantity||1)),rev=Number(it.unit_amount||0)*q,img=t(it.image||"",500);
       if(!totals[name])totals[name]={name,quantity:0,revenue_cents:0,image:img};
       totals[name].quantity+=q;
       totals[name].revenue_cents+=rev;
       if(!totals[name].image&&img)totals[name].image=img;
     }
   }
   let champions=Object.values(totals)
     .sort((a,b)=>b.quantity-a.quantity||b.revenue_cents-a.revenue_cents)
     .slice(0,3)
     .map((x,i)=>({...x,position:i+1}));
   return J({ok:true,enabled:true,title:t(cfg.title||"Campeões de venda",80),champions},200,h)
 }
 if(u.pathname==="/sales-champions-config"&&q.method==="GET"){
   let x=await e.ORDER_DB.prepare("SELECT value_json FROM app_settings WHERE setting_key='sales_champions_config'").first();
   return J({ok:true,config:parse(x?.value_json||'{"enabled":true,"title":"Campeões de venda"}')},200,h)
 }
 if(u.pathname==="/sales-champions-config"&&q.method==="PATCH"){
   let b=await q.json(),cfg={enabled:b.enabled!==false,title:t(b.title||"Campeões de venda",80)};
   await e.ORDER_DB.prepare("INSERT INTO app_settings(setting_key,value_json,updated_at_utc) VALUES('sales_champions_config',?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json,updated_at_utc=CURRENT_TIMESTAMP").bind(JSON.stringify(cfg)).run();
   return J({ok:true,config:cfg},200,h)
 }
 if(u.pathname==="/menu-images"){
   const prefix="menu_image:";
   const slug=value=>String(value||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,100);
   const validImage=value=>{
     if(typeof value!=="string"||value.length>360000)return false;
     const matched=value.match(/^data:image\/(jpeg|png|webp);base64,([a-z0-9+/]+={0,2})$/i);
     if(!matched||matched[2].length%4!==0)return false;
     try{
       const header=atob(matched[2].slice(0,16));
       if(matched[1].toLowerCase()==="jpeg")return header.startsWith("\xff\xd8\xff");
       if(matched[1].toLowerCase()==="png")return header.startsWith("\x89PNG\r\n\x1a\n");
       return header.startsWith("RIFF")&&header.slice(8,12)==="WEBP";
     }catch(_){return false}
   };
   if(q.method==="GET"){
     const rows=await e.ORDER_DB.prepare("SELECT value_json FROM app_settings WHERE setting_key LIKE ? ORDER BY setting_key").bind(prefix+"%").all();
     const images={};
     for(const row of rows.results||[]){
       const value=parse(row.value_json||"")||{};
       if(value.name&&validImage(value.image))images[value.name]=value.image;
     }
     return J({ok:true,images},200,h);
   }
   if(q.method==="PATCH"){
     const input=await q.json().catch(()=>null),name=t(input?.item_name||"",120).trim(),image=typeof input?.image==="string"?input.image:"";
     if(!input||typeof input!=="object"||Array.isArray(input)||!name)return J({ok:false,erro:"Informe o produto para a foto."},400,h);
     const settingKey=prefix+slug(name);
     if(!image){
       await e.ORDER_DB.prepare("DELETE FROM app_settings WHERE setting_key=?").bind(settingKey).run();
       return J({ok:true,item_name:name,image:"",fallback:true},200,h);
     }
     if(!validImage(image))return J({ok:false,erro:"Escolha uma foto JPG, PNG ou WebP de até 360 KB após a compressão."},400,h);
     const stored=JSON.stringify({name,image});
     await e.ORDER_DB.prepare("INSERT INTO app_settings(setting_key,value_json,updated_at_utc) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json,updated_at_utc=CURRENT_TIMESTAMP").bind(settingKey,stored).run();
     return J({ok:true,item_name:name,image},200,h);
   }
   return J({ok:false,erro:"Método não suportado."},405,h);
 }
/* Insert before the Worker's fiscal-settings routes, replacing the two old drink-settings branches. */
 if(u.pathname==="/drink-settings"||u.pathname==="/promotion-banner"){
   const isPromotion=u.pathname==="/promotion-banner";
   const key=isPromotion?"promotion_banner":"drink_settings";
   const types=["normal","zero"];
   const shortText=(value,limit)=>typeof value==="string"?value.trim().slice(0,limit):"";
   const cleanList=list=>[...new Set((Array.isArray(list)?list:[]).filter(x=>typeof x==="string").map(x=>shortText(x.replace(/[<>]/g,""),80)).filter(Boolean))].slice(0,100);
   function drinks(input){
     const brands=cleanList(input.refri_brands);
     if(!brands.length)brands.push("Coca-Cola");
     return {refri_brands:brands,refri_variants:Object.fromEntries(brands.map(brand=>{
       const requested=input.refri_variants?.[brand];
       const available=types.filter(type=>Array.isArray(requested)&&requested.includes(type));
       return [brand,available.length?available:types];
      })),juice_flavors:cleanList(input.juice_flavors),juice_price:8,
        juice_milk_fee_cents:Number.isSafeInteger(Number(input.juice_milk_fee_cents))?Math.max(0,Math.min(100000,Number(input.juice_milk_fee_cents))):0};
   }
   function validDate(value){
     return /^\d{4}-\d{2}-\d{2}$/.test(value)&&value.slice(0,4)!=="0000"&&
       Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
   }
   const validTime=value=>/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
   function validImage(value){
     if(typeof value!=="string"||value.length>360000)return false;
     const matched=value.match(/^data:image\/(jpeg|png|webp|gif);base64,([a-z0-9+/]+={0,2})$/i);
     if(!matched||matched[2].length%4!==0)return false;
     try{
       const header=atob(matched[2].slice(0,16));
       if(matched[1].toLowerCase()==="jpeg")return header.startsWith("\xff\xd8\xff");
       if(matched[1].toLowerCase()==="gif")return header.startsWith("GIF87a")||header.startsWith("GIF89a");
       if(matched[1].toLowerCase()==="png")return header.startsWith("\x89PNG\r\n\x1a\n");
       return header.startsWith("RIFF")&&header.slice(8,12)==="WEBP";
     }catch(_){return false}
   }
   function promotion(input){
     return {enabled:input.enabled===true,title:shortText(input.title,120),text:shortText(input.text,1500),
       start_date:shortText(input.start_date,10),start_time:shortText(input.start_time,5),
       end_date:shortText(input.end_date,10),end_time:shortText(input.end_time,5),
       image:validImage(input.image)?input.image:""};
   }
   function activePromotion(banner){
     if(!banner.enabled||(!banner.title&&!banner.text&&!banner.image))return false;
     const time=new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Bahia",year:"numeric",month:"2-digit",day:"2-digit",
       hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date());
     const start=banner.start_date?banner.start_date+" "+(banner.start_time||"00:00"):"";
     const end=banner.end_date?banner.end_date+" "+(banner.end_time||"23:59"):"";
     return (!start||time>=start)&&(!end||time<=end);
   }
   if(q.method==="GET"){
     const record=await e.ORDER_DB.prepare("SELECT value_json FROM app_settings WHERE setting_key=?").bind(key).first();
     const stored=parse(record?.value_json||"{}")||{};
     if(!isPromotion)return J({ok:true,settings:drinks(stored)},200,h);
     const banner=promotion(stored);
     return J({ok:true,banner:u.searchParams.get("active")==="1"&&!activePromotion(banner)?null:banner},200,h);
   }
   if(q.method==="PATCH"){
     const input=await q.json().catch(()=>null);
     if(!input||typeof input!=="object"||Array.isArray(input))return J({ok:false,erro:"Dados inválidos."},400,h);
     let settings;
     if(isPromotion){
       settings=promotion(input);
       for(const edge of ["start","end"]){
         const date=input[edge+"_date"];
         const time=input[edge+"_time"];
         if((date&&!validDate(date))||(time&&(!date||!validTime(time))))return J({ok:false,erro:"Informe uma data válida para cada horário preenchido."},400,h);
       }
       if(settings.start_date&&settings.end_date&&
         settings.start_date+" "+(settings.start_time||"00:00")>settings.end_date+" "+(settings.end_time||"23:59")){
         return J({ok:false,erro:"O término deve ser depois do início."},400,h);
       }
       if(input.image&&!settings.image)return J({ok:false,erro:"Escolha uma imagem válida no formato JPG, PNG, WebP ou GIF."},400,h);
       if(settings.enabled&&!settings.title&&!settings.text&&!settings.image)return J({ok:false,erro:"Inclua um título, texto ou foto para ativar."},400,h);
     }else{
       settings=drinks(input);
     }
     await e.ORDER_DB.prepare("INSERT INTO app_settings(setting_key,value_json,updated_at_utc) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json,updated_at_utc=CURRENT_TIMESTAMP")
       .bind(key,JSON.stringify(settings)).run();
     return J(isPromotion?{ok:true,banner:settings}:{ok:true,settings},200,h);
   }
 }


 if(u.pathname==="/fiscal-settings"&&q.method==="GET"){let x=await e.ORDER_DB.prepare("SELECT value_json FROM app_settings WHERE setting_key='fiscal_settings'").first(),v=parse(x?.value_json||"{}");return J({ok:true,settings:v},200,h)}
 if(u.pathname==="/fiscal-settings"&&q.method==="PATCH"){let b=await q.json().catch(()=>({})),v={enabled:b.enabled!==false,allow_at_order:b.allow_at_order!==false,allow_at_cash:b.allow_at_cash!==false,portal_url:t(b.portal_url||"",500),provider_mode:t(b.provider_mode||"portal",30),issuer:b.issuer||{},fields:Array.isArray(b.fields)?b.fields:[]};await e.ORDER_DB.prepare("INSERT INTO app_settings(setting_key,value_json,updated_at_utc) VALUES('fiscal_settings',?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET value_json=excluded.value_json,updated_at_utc=CURRENT_TIMESTAMP").bind(JSON.stringify(v)).run();return J({ok:true,settings:v},200,h)}
 let fm=u.pathname.match(/^\/staff-orders\/([^/]+)\/fiscal$/);if(fm&&q.method==="POST"){let k=decodeURIComponent(fm[1]),b=await q.json().catch(()=>({})),old=await e.ORDER_DB.prepare("SELECT * FROM orders WHERE order_key=?").bind(k).first();if(!old)return J({ok:false,erro:"Pedido nao encontrado."},404,h);let req=b.requested!==false,status=t(b.status||(req?"solicitada":"nao_solicitada"),30),data=b.data||{};await e.ORDER_DB.prepare("UPDATE orders SET fiscal_requested=?,fiscal_status=?,fiscal_json=?,updated_at_utc=CURRENT_TIMESTAMP WHERE order_key=?").bind(req?1:0,status,JSON.stringify(data).slice(0,10000),k).run();let r=await e.ORDER_DB.prepare("SELECT * FROM orders WHERE order_key=?").bind(k).first();return J({ok:true,order:row(r)},200,h)}

 let pfm=u.pathname.match(/^\/staff-orders\/(.+)\/partial-payment\/([^\/]+)\/fiscal$/);
 if(pfm&&q.method==="POST"){
   let k=decodeURIComponent(pfm[1]),pid=decodeURIComponent(pfm[2]),b=await q.json().catch(()=>({})),
       old=await e.ORDER_DB.prepare("SELECT * FROM orders WHERE order_key=?").bind(k).first();
   if(!old)return J({ok:false,erro:"Pedido nao encontrado."},404,h);
   let alloc=parse(old.payment_allocations_json||"[]");if(!Array.isArray(alloc))alloc=[];
   let p=alloc.find(x=>String(x.payment_id)===pid);if(!p)return J({ok:false,erro:"Pagamento nao encontrado."},404,h);
   p.fiscal_requested=b.requested!==false;
   p.fiscal_status=t(b.status||(p.fiscal_requested?"solicitada":"nao_solicitada"),30);
   if(b.data&&typeof b.data==="object")p.fiscal_data=b.data;
   const allocationJson=JSON.stringify(alloc);
   if(allocationJson.length>100000)return J({ok:false,erro:"O histórico de pagamentos atingiu o limite permitido."},409,h);
   const write=await e.ORDER_DB.prepare("UPDATE orders SET payment_allocations_json=?,updated_at_utc=CURRENT_TIMESTAMP WHERE order_key=? AND payment_allocations_json IS ?").bind(allocationJson,k,old.payment_allocations_json??null).run();
   if(write.meta?.changes!==1)return J({ok:false,erro:"O pagamento mudou. Atualize a fila para editar os dados fiscais."},409,h);
   let r=await e.ORDER_DB.prepare("SELECT * FROM orders WHERE order_key=?").bind(k).first();
   return J({ok:true,order:row(r),payment:p},200,h)
 }
 if(u.pathname==="/fiscal-issue"&&q.method==="POST"){let b=await q.json().catch(()=>({}));if(!e.FISCAL_API_URL||!e.FISCAL_API_TOKEN)return J({ok:false,erro:"Emissor fiscal por API ainda nao configurado. Use o modo Abrir portal do emissor ou configure FISCAL_API_URL e FISCAL_API_TOKEN no Worker."},501,h);let r=await fetch(e.FISCAL_API_URL,{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+e.FISCAL_API_TOKEN},body:JSON.stringify(b)}),txt=await r.text();let d;try{d=JSON.parse(txt)}catch{d={raw:txt}}return J({ok:r.ok,provider_status:r.status,result:d},r.ok?200:502,h)}


 if(u.pathname==="/people-management"&&q.method==="GET"){await ensurePeopleDefaults(e);
   let p=await e.ORDER_DB.prepare("SELECT * FROM staff_people ORDER BY active DESC,name").all(),
       tt=await e.ORDER_DB.prepare("SELECT * FROM staff_people_tasks ORDER BY sector,phase,sort_order,task_text").all();
   return J({ok:true,people:(p.results||[]),tasks:(tt.results||[]).map(x=>({...x,responsibles:parse(x.responsibles_json)}))},200,h)
 }
 if(u.pathname==="/people-management/people"&&q.method==="POST"){await ensurePeopleDefaults(e);
   let b=await q.json().catch(()=>({})),name=t(b.name||"",140),wh=t(b.whatsapp||"",40),notes=t(b.notes||"",600);
   if(name.length<2)return J({ok:false,erro:"Informe o nome do colaborador."},400,h);
   let k="person-"+crypto.randomUUID();
   await e.ORDER_DB.prepare("INSERT INTO staff_people(person_key,name,whatsapp,active,notes) VALUES(?,?,?,1,?)").bind(k,name,wh,notes).run();
   let r=await e.ORDER_DB.prepare("SELECT * FROM staff_people WHERE person_key=?").bind(k).first();
   return J({ok:true,person:r},200,h)
 }
 if(u.pathname.startsWith("/people-management/people/"))await ensurePeopleDefaults(e);
 let peopleMatch=u.pathname.match(/^\/people-management\/people\/([^\/]+)$/);
 if(peopleMatch&&q.method==="PATCH"){
   let k=decodeURIComponent(peopleMatch[1]),b=await q.json().catch(()=>({})),name=t(b.name||"",140),wh=t(b.whatsapp||"",40),notes=t(b.notes||"",600);
   if(name.length<2)return J({ok:false,erro:"Informe o nome do colaborador."},400,h);
   await e.ORDER_DB.prepare("UPDATE staff_people SET name=?,whatsapp=?,active=?,notes=?,updated_at_utc=CURRENT_TIMESTAMP WHERE person_key=?")
     .bind(name,wh,b.active===false?0:1,notes,k).run();
   let r=await e.ORDER_DB.prepare("SELECT * FROM staff_people WHERE person_key=?").bind(k).first();
   return J({ok:true,person:r},200,h)
 }
 if(peopleMatch&&q.method==="DELETE"){
   let k=decodeURIComponent(ppm[1]);
   await e.ORDER_DB.prepare("DELETE FROM staff_people WHERE person_key=?").bind(k).run();
   let tr=await e.ORDER_DB.prepare("SELECT task_key,responsibles_json FROM staff_people_tasks").all(),up=[];
   for(const x of (tr.results||[])){
     let a=parse(x.responsibles_json).filter(v=>v!==k);
     up.push(e.ORDER_DB.prepare("UPDATE staff_people_tasks SET responsibles_json=?,updated_at_utc=CURRENT_TIMESTAMP WHERE task_key=?").bind(JSON.stringify(a),x.task_key))
   }
   if(up.length)await e.ORDER_DB.batch(up);
   return J({ok:true},200,h)
 }
 if(u.pathname==="/people-management/tasks"&&q.method==="POST"){await ensurePeopleDefaults(e);
   let b=await q.json().catch(()=>({})),txt=t(b.task_text||"",500),sector=t(b.sector||"Atividades Gerais",80),
       phase=t(b.phase||"Atividades compartilhadas",100),shift=t(b.shift||"Almoço e Janta",40),
       resp=Array.isArray(b.responsibles)?b.responsibles.map(x=>t(x,100)).filter(Boolean):[];
   if(txt.length<3)return J({ok:false,erro:"Informe a atividade."},400,h);
   let k="task-"+crypto.randomUUID(),mx=await e.ORDER_DB.prepare("SELECT COALESCE(MAX(sort_order),0) m FROM staff_people_tasks").first();
   await e.ORDER_DB.prepare("INSERT INTO staff_people_tasks(task_key,sector,phase,task_text,shift,responsibles_json,active,is_seed,sort_order) VALUES(?,?,?,?,?,?,1,0,?)")
     .bind(k,sector,phase,txt,shift,JSON.stringify(resp),Number(mx?.m||0)+1).run();
   let r=await e.ORDER_DB.prepare("SELECT * FROM staff_people_tasks WHERE task_key=?").bind(k).first();
   return J({ok:true,task:{...r,responsibles:parse(r.responsibles_json)}},200,h)
 }
 if(u.pathname==="/people-management/tasks"&&q.method==="PATCH"){await ensurePeopleDefaults(e);
   let b=await q.json().catch(()=>({})),items=Array.isArray(b.items)?b.items:[],stm=[];
   for(const x of items){
     let k=t(x.task_key||"",120),txt=t(x.task_text||"",500);if(!k||txt.length<3)continue;
     let resp=Array.isArray(x.responsibles)?x.responsibles.map(v=>t(v,100)).filter(Boolean):[];
     stm.push(e.ORDER_DB.prepare("UPDATE staff_people_tasks SET sector=?,phase=?,task_text=?,shift=?,responsibles_json=?,active=?,updated_at_utc=CURRENT_TIMESTAMP WHERE task_key=?")
       .bind(t(x.sector||"Atividades Gerais",80),t(x.phase||"Atividades compartilhadas",100),txt,t(x.shift||"Almoço e Janta",40),JSON.stringify(resp),x.active===false?0:1,k))
   }
   if(stm.length)await e.ORDER_DB.batch(stm);
   return J({ok:true,updated:stm.length},200,h)
 }
 if(u.pathname.startsWith("/people-management/tasks/"))await ensurePeopleDefaults(e);
 let ptm=u.pathname.match(/^\/people-management\/tasks\/([^\/]+)$/);
 if(ptm&&q.method==="DELETE"){
   let k=decodeURIComponent(ptm[1]);
   await e.ORDER_DB.prepare("DELETE FROM staff_people_tasks WHERE task_key=?").bind(k).run();
   return J({ok:true},200,h)
 }

 if(u.pathname==="/technical-recipes"&&q.method==="GET"){
   await ensureRecipeSchema(e);
   await ensureCashSchema(e);
    const menuCatalog=[{"category":"Sopas","item_name":"Sopa de Carne"},{"category":"Pratos Executivos","item_name":"Filezinhos de Frango"},{"category":"Pratos Executivos","item_name":"Alcatra Acebolada"},{"category":"Pratos Executivos","item_name":"Frango ou Carne à Parmegiana"},{"category":"Pratos Executivos","item_name":"Carneiro"},{"category":"Salada Tropical","item_name":"Salada Tropical da Casa"},{"category":"Cuscuz","item_name":"Cuscuz com ovo e queijo"},{"category":"Cuscuz","item_name":"Chapada Diamantina"},{"category":"Cuscuz","item_name":"Completão"},{"category":"Cuscuz","item_name":"Cuscuz com Carneiro"},{"category":"Omeletes","item_name":"Omelete de Frango"},{"category":"Omeletes","item_name":"Omelete de Carne do Sol"},{"category":"Tapiocas","item_name":"Tapioca de Frango"},{"category":"Tapiocas","item_name":"Tapioca de Carne do Sol"},{"category":"Hambúrgueres","item_name":"X-Salada"},{"category":"Hambúrgueres","item_name":"X-Frango"},{"category":"Hambúrgueres","item_name":"X-Alcatra"},{"category":"Hambúrgueres","item_name":"X-Tudo"},{"category":"Bebidas","item_name":"Heineken lata"},{"category":"Bebidas","item_name":"Água com gás 500 ml"},{"category":"Bebidas","item_name":"Água sem gás 500 ml"},{"category":"Bebidas","item_name":"Água 1,5 L"},{"category":"Bebidas","item_name":"Refrigerante 350 ml"},{"category":"Bebidas","item_name":"Suco"},{"category":"Bebidas","item_name":"Shake de banana proteico"},{"category":"Cafés","item_name":"Café 200 ml"},{"category":"Cafés","item_name":"Café com leite 200 ml"},{"category":"Cafés","item_name":"Café descafeinado 200 ml"},{"category":"Extras","item_name":"Ovo"},{"category":"Extras","item_name":"Batata frita"},{"category":"Extras","item_name":"Salada Tomate e Alface"},{"category":"Extras","item_name":"Arroz"},{"category":"Extras","item_name":"Feijão"},{"category":"Extras","item_name":"Sumo de limão"}];
   for(const item of menuCatalog)if(item.category==='Hambúrgueres')item.category='Lanches';
   menuCatalog.push({category:'Lanches',item_name:'Pão com ovo'},{category:'Lanches',item_name:'Pão com queijo e ovo'});
   let cash={results:[]},rr={results:[]};
   try{cash=await e.ORDER_DB.prepare("SELECT item_key,name,category FROM cash_items ORDER BY category,name").all()}catch{}
   try{rr=await e.ORDER_DB.prepare("SELECT * FROM technical_recipes ORDER BY product_name").all()}catch{}

   let recipes=[],map={};
   const slug=s=>String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");

   for(const x of menuCatalog){
     let ik=slug(x.item_name);
     map[ik]={item_key:ik,item_name:x.item_name,category:x.category,source:"cardapio"}
   }
   for(const x of (cash.results||[])){
     if(!map[x.item_key])map[x.item_key]={
       item_key:x.item_key,item_name:x.name,category:"Mercearia — "+(x.category||"Outros"),source:"mercearia"
     }
   }
   for(const r of (rr.results||[])){
     if (r.product_key==='vinagrete' || slug(r.product_name)==='vinagrete') continue;
     let it={results:[]};
     try{
       it=await e.ORDER_DB.prepare(
         "SELECT id,ingredient_name,quantity,unit,custom_unit,sort_order,notes FROM technical_recipe_items WHERE product_key=? ORDER BY sort_order,id"
       ).bind(r.product_key).all()
     }catch{}
     recipes.push({...r,items:it.results||[]});
     if(!map[r.product_key])map[r.product_key]={
       item_key:r.product_key,item_name:r.product_name,category:"Novos pratos",source:"ficha"
     }
   }

   return J({
     ok:true,
     products:Object.values(map).sort((a,b)=>
       String(a.category).localeCompare(String(b.category),"pt-BR")||
       String(a.item_name).localeCompare(String(b.item_name),"pt-BR")
     ),
     recipes
   },200,h)
 }
 let tr=u.pathname.match(/^\/technical-recipes\/([^\/]+)$/);
 if(tr&&q.method==="GET"){await ensureRecipeSchema(e);
   let k=decodeURIComponent(tr[1]),r=await e.ORDER_DB.prepare("SELECT * FROM technical_recipes WHERE product_key=?").bind(k).first();
   let it=await e.ORDER_DB.prepare("SELECT id,ingredient_name,quantity,unit,custom_unit,sort_order,notes FROM technical_recipe_items WHERE product_key=? ORDER BY sort_order,id").bind(k).all();
   return J({ok:true,recipe:r||{product_key:k,product_name:"",notes:""},items:it.results||[]},200,h)
 }
 if(tr&&q.method==="PUT"){await ensureRecipeSchema(e);
   let k=decodeURIComponent(tr[1]),b=await q.json().catch(()=>({})),name=t(b.product_name||"",160),notes=t(b.notes||"",1500),
       items=Array.isArray(b.items)?b.items:[];
   if(!k||!name)return J({ok:false,erro:"Produto inválido."},400,h);
   await e.ORDER_DB.prepare("INSERT INTO technical_recipes(product_key,product_name,notes,updated_at_utc) VALUES(?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(product_key) DO UPDATE SET product_name=excluded.product_name,notes=excluded.notes,updated_at_utc=CURRENT_TIMESTAMP").bind(k,name,notes).run();
   let stm=[e.ORDER_DB.prepare("DELETE FROM technical_recipe_items WHERE product_key=?").bind(k)],ord=0;
   for(const x of items){
     let ing=t(x.ingredient_name||"",160);if(!ing)continue;
     let qty=Math.max(0,safeNum(x.quantity,0)),unit=t(x.unit||"",60),custom=t(x.custom_unit||"",80),n=t(x.notes||"",300);
     stm.push(e.ORDER_DB.prepare("INSERT INTO technical_recipe_items(product_key,ingredient_name,quantity,unit,custom_unit,sort_order,notes,updated_at_utc) VALUES(?,?,?,?,?,?,?,CURRENT_TIMESTAMP)").bind(k,ing,qty,unit,custom,ord++,n))
   }
   await e.ORDER_DB.batch(stm);
   let it=await e.ORDER_DB.prepare("SELECT id,ingredient_name,quantity,unit,custom_unit,sort_order,notes FROM technical_recipe_items WHERE product_key=? ORDER BY sort_order,id").bind(k).all();
   return J({ok:true,recipe:{product_key:k,product_name:name,notes,items:it.results||[]}},200,h)
 }
 if(tr&&q.method==="DELETE"){await ensureRecipeSchema(e);
   let k=decodeURIComponent(tr[1]);
   await e.ORDER_DB.batch([e.ORDER_DB.prepare("DELETE FROM technical_recipe_items WHERE product_key=?").bind(k),e.ORDER_DB.prepare("DELETE FROM technical_recipes WHERE product_key=?").bind(k)]);
   return J({ok:true},200,h)
 }
 if(u.pathname==="/product-costs"&&q.method==="GET"){let r=await e.ORDER_DB.prepare("SELECT item_key,item_name,cost_cents,updated_at_utc FROM product_costs ORDER BY item_name").all();return J({ok:true,items:r.results||[]},200,h)}
 if(u.pathname==="/product-costs"&&q.method==="PATCH"){let b=await q.json(),xs=Array.isArray(b.items)?b.items:[];for(const x of xs){let n=t(x.item_name||x.name,120).trim(),ik=t(x.item_key||"",120).trim();if(n&&ik)await e.ORDER_DB.prepare("INSERT INTO product_costs(item_key,item_name,cost_cents,updated_at_utc) VALUES(?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(item_key) DO UPDATE SET item_name=excluded.item_name,cost_cents=excluded.cost_cents,updated_at_utc=CURRENT_TIMESTAMP").bind(ik,n,c(x.cost_cents)).run()}return J({ok:true},200,h)}
 if(u.pathname==="/operating-costs"&&q.method==="GET"){let mk=t(u.searchParams.get("month")||B().day.slice(0,7),7),x=await e.ORDER_DB.prepare("SELECT * FROM operating_costs WHERE month_key=?").bind(mk).first();return J({ok:true,month:mk,costs:x||{month_key:mk,personnel_cents:0,maintenance_cents:0,depreciation_cents:0,other_fixed_cents:0,taxes_pct:0,card_fees_pct:0,platform_fees_pct:0,waste_pct:0,other_variable_pct:0}},200,h)}
 if(u.pathname==="/operating-costs"&&q.method==="PATCH"){let b=await q.json(),mk=t(b.month_key||B().day.slice(0,7),7);await e.ORDER_DB.prepare("INSERT INTO operating_costs(month_key,personnel_cents,maintenance_cents,depreciation_cents,other_fixed_cents,taxes_pct,card_fees_pct,platform_fees_pct,waste_pct,other_variable_pct,updated_at_utc) VALUES(?,?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(month_key) DO UPDATE SET personnel_cents=excluded.personnel_cents,maintenance_cents=excluded.maintenance_cents,depreciation_cents=excluded.depreciation_cents,other_fixed_cents=excluded.other_fixed_cents,taxes_pct=excluded.taxes_pct,card_fees_pct=excluded.card_fees_pct,platform_fees_pct=excluded.platform_fees_pct,waste_pct=excluded.waste_pct,other_variable_pct=excluded.other_variable_pct,updated_at_utc=CURRENT_TIMESTAMP").bind(mk,c(b.personnel_cents),c(b.maintenance_cents),c(b.depreciation_cents),c(b.other_fixed_cents),pct(b.taxes_pct),pct(b.card_fees_pct),pct(b.platform_fees_pct),pct(b.waste_pct),pct(b.other_variable_pct)).run();return J({ok:true,month:mk},200,h)}

 if(u.pathname==="/market-purchases"&&q.method==="POST"){await ensureMarketSchema(e);
   let b=await q.json().catch(()=>({})),items=Array.isArray(b.items)?b.items:[],day=t(b.purchase_date||B().day,10);
   if(!items.length)return J({ok:false,erro:"Inclua pelo menos um item na compra."},400,h);
   let key=marketKey(),rows=[],total=0;
   for(const x of items){
     let name=t(x.item_name||"",160);if(!name)continue;
     let qty=Math.max(0.0001,safeNum(x.quantity,1)),unit=t(x.unit||"UN",20),wv=Math.max(0,safeNum(x.weight_value,0)),
         wu=t(x.weight_unit||"",20),up=Math.max(0,c(x.unit_price_cents)),
         line=x.total_cents!=null?Math.max(0,c(x.total_cents)):Math.round(qty*up);
     if(!line&&up)line=Math.round(qty*up);
     total+=line;
     rows.push({name,category:t(x.category||"Outros",80),qty,unit,wv,wu,up,line});
   }
   if(!rows.length)return J({ok:false,erro:"Nenhum item válido foi informado."},400,h);
   let declared=Math.max(0,c(b.total_cents));if(declared>0)total=declared;
   await e.ORDER_DB.prepare("INSERT INTO market_purchases(purchase_key,source,supplier,supplier_cnpj,document_number,purchase_date,purchase_time,payment_method,notes,receipt_text,total_cents) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
     .bind(key,t(b.source||"manual",20),t(b.supplier||"",180),t(b.supplier_cnpj||"",30),t(b.document_number||"",80),day,t(b.purchase_time||"",10),t(b.payment_method||"",60),t(b.notes||"",1000),String(b.receipt_text||"").slice(0,30000),total).run();
   let stm=rows.map(x=>e.ORDER_DB.prepare("INSERT INTO market_purchase_items(purchase_key,item_name,category,quantity,unit,weight_value,weight_unit,unit_price_cents,total_cents) VALUES(?,?,?,?,?,?,?,?,?)")
     .bind(key,x.name,x.category,x.qty,x.unit,x.wv,x.wu,x.up,x.line));
   if(stm.length)await e.ORDER_DB.batch(stm);
   let r=await e.ORDER_DB.prepare("SELECT * FROM market_purchases WHERE purchase_key=?").bind(key).first();
   return J({ok:true,purchase:await marketPurchaseWithItems(e.ORDER_DB,r)},200,h)
 }
 if(u.pathname==="/market-purchases"&&q.method==="GET"){await ensureMarketSchema(e);
   let s=t(u.searchParams.get("start")||"",10),en=t(u.searchParams.get("end")||"",10),lim=Math.min(1000,Math.max(1,Number(u.searchParams.get("limit")||300))),
       st=s&&en?e.ORDER_DB.prepare("SELECT * FROM market_purchases WHERE purchase_date BETWEEN ? AND ? ORDER BY purchase_date DESC,purchase_time DESC,created_at_utc DESC LIMIT ?").bind(s,en,lim)
               :e.ORDER_DB.prepare("SELECT * FROM market_purchases ORDER BY purchase_date DESC,purchase_time DESC,created_at_utc DESC LIMIT ?").bind(lim),
       rr=await st.all(),out=[];
   for(const r of (rr.results||[]))out.push(await marketPurchaseWithItems(e.ORDER_DB,r));
   return J({ok:true,purchases:out},200,h)
 }
 let md=u.pathname.match(/^\/market-purchases\/([^\/]+)$/);
 if(md&&q.method==="DELETE"){
   let k=decodeURIComponent(md[1]),old=await e.ORDER_DB.prepare("SELECT purchase_key FROM market_purchases WHERE purchase_key=?").bind(k).first();
   if(!old)return J({ok:false,erro:"Compra não encontrada."},404,h);
   await e.ORDER_DB.batch([
     e.ORDER_DB.prepare("DELETE FROM market_purchase_items WHERE purchase_key=?").bind(k),
     e.ORDER_DB.prepare("DELETE FROM market_purchases WHERE purchase_key=?").bind(k)
   ]);
   return J({ok:true},200,h)
 }
 if(u.pathname==="/market-analytics"&&q.method==="GET"){await ensureMarketSchema(e);
   let s=t(u.searchParams.get("start")||B().day,10),en=t(u.searchParams.get("end")||B().day,10);
   let ps=await e.ORDER_DB.prepare("SELECT * FROM market_purchases WHERE purchase_date BETWEEN ? AND ? ORDER BY purchase_date,purchase_time").bind(s,en).all(),
       ir=await e.ORDER_DB.prepare("SELECT i.*,p.supplier,p.purchase_date,p.purchase_time FROM market_purchase_items i JOIN market_purchases p ON p.purchase_key=i.purchase_key WHERE p.purchase_date BETWEEN ? AND ? ORDER BY p.purchase_date,p.purchase_time,i.id").bind(s,en).all(),
       purchases=ps.results||[],items=ir.results||[];
   let purchaseTotal=purchases.reduce((a,x)=>a+Number(x.total_cents||0),0),
       bySupplier={},byCategory={},byItem={},priceHistory={};
   for(const x of items){
     let amount=Number(x.total_cents||0),sup=x.supplier||"Não informado",cat=x.category||"Outros",name=x.item_name||"Item";
     bySupplier[sup]=(bySupplier[sup]||0)+amount;byCategory[cat]=(byCategory[cat]||0)+amount;
     if(!byItem[name])byItem[name]={quantity:0,total_cents:0,last_unit_price_cents:0,last_date:""};
     byItem[name].quantity+=Number(x.quantity||0);byItem[name].total_cents+=amount;
     let stamp=(x.purchase_date||"")+" "+(x.purchase_time||"");
     if(!byItem[name].last_date||stamp>=byItem[name].last_date){byItem[name].last_date=stamp;byItem[name].last_unit_price_cents=Number(x.unit_price_cents||0)}
     if(!priceHistory[name])priceHistory[name]=[];
     priceHistory[name].push({date:stamp,price:Number(x.unit_price_cents||0),supplier:sup})
   }
   let ord=await e.ORDER_DB.prepare("SELECT CASE WHEN payment_status='gratuito' THEN payment_paid_cents ELSE total_cents END AS total_cents FROM orders WHERE day BETWEEN ? AND ? AND COALESCE(record_state,'active')='active' AND (payment_status='pago' OR (payment_status='gratuito' AND payment_paid_cents>0))").bind(s,en).all(),
       salesRevenue=(ord.results||[]).reduce((a,x)=>a+Number(x.total_cents||0),0),salesOrders=(ord.results||[]).length,
       priceChanges=[];
   for(const [name,hist] of Object.entries(priceHistory)){
     hist.sort((a,b)=>a.date.localeCompare(b.date));if(hist.length<2)continue;
     let prev=hist[hist.length-2],last=hist[hist.length-1],pct=prev.price?((last.price-prev.price)/prev.price*100):0;
     priceChanges.push({name,previous_cents:prev.price,current_cents:last.price,change_pct:pct,supplier:last.supplier})
   }
   priceChanges.sort((a,b)=>Math.abs(b.change_pct)-Math.abs(a.change_pct));
   let topSupplier=Object.entries(bySupplier).sort((a,b)=>b[1]-a[1])[0],topCategory=Object.entries(byCategory).sort((a,b)=>b[1]-a[1])[0],
       ratio=salesRevenue?purchaseTotal/salesRevenue*100:0,insights=[];
   if(topSupplier)insights.push("Maior fornecedor no período: "+topSupplier[0]+" ("+(topSupplier[1]/100).toFixed(2)+" R$).");
   if(topCategory)insights.push("Categoria com maior gasto: "+topCategory[0]+" ("+(topCategory[1]/100).toFixed(2)+" R$).");
   if(salesRevenue)insights.push("Compras de mercado equivalem a "+ratio.toFixed(1)+"% do faturamento pago no mesmo período.");
   if(ratio>50)insights.push("Atenção: compras estão acima de 50% do faturamento do período.");
   else if(ratio>0&&ratio<30)insights.push("Relação compras/faturamento abaixo de 30% no período.");
   if(priceChanges.length&&Math.abs(priceChanges[0].change_pct)>=5)insights.push("Maior variação recente de preço: "+priceChanges[0].name+" ("+(priceChanges[0].change_pct>=0?"+":"")+priceChanges[0].change_pct.toFixed(1)+"%).");
   return J({ok:true,start:s,end:en,summary:{
     purchases_cents:purchaseTotal,purchase_count:purchases.length,avg_purchase_cents:purchases.length?Math.round(purchaseTotal/purchases.length):0,
     sales_revenue_cents:salesRevenue,sales_orders:salesOrders,purchase_to_sales_pct:ratio,balance_after_purchases_cents:salesRevenue-purchaseTotal
   },by_supplier:bySupplier,by_category:byCategory,by_item:byItem,price_changes:priceChanges.slice(0,20),insights},200,h)
 }
 if(u.pathname==="/customer-analytics"&&q.method==="GET"){
  await ensureOrdersSchema(e);await ensureCustomerSchema(e);
  const validDay=value=>/^\d{4}-\d{2}-\d{2}$/.test(String(value||''));
  let s=t(u.searchParams.get('start')||B().day,10),en=t(u.searchParams.get('end')||B().day,10);
  if(!validDay(s))s=B().day;if(!validDay(en))en=s;if(s>en)[s,en]=[en,s];
  const filter=customerPhoneKey(u.searchParams.get('phone')||''),result=await e.ORDER_DB.prepare("SELECT * FROM orders WHERE COALESCE(record_state,'active')='active' AND COALESCE(customer_phone,'')<>'' ORDER BY day,created_at_local,general_number LIMIT 20000").all();
  const all=new Map(),period=new Map(),weekdayNames=['Domingo','Segunda-feira','Terça-feira','Quarta-feira','Quinta-feira','Sexta-feira','Sábado'];
  const add=(map,o,includeOrder)=>{
    const phone=customerPhoneKey(o.customer_phone);if(!phone)return;
    const amount=Math.max(0,f123CashSaleValue(o)),day=String(o.day||''),time=String(o.created_at_local||'').slice(11,16)||String(o.created_at_local||'').slice(0,5)||'';
    let item=map.get(phone);if(!item)item={phone_key:phone,phone:customerPhoneDisplay(o.customer_phone)||phone,customer_name:t(o.customer_name||'',120),orders_count:0,spent_cents:0,first_order_day:day,last_order_day:day,first_order_at:day+' '+time,last_order_at:day+' '+time,weekdays:{},hours:{},orders:[]};
    item.orders_count++;item.spent_cents+=amount;
    if(!item.customer_name&&o.customer_name)item.customer_name=t(o.customer_name,120);
    if(!item.first_order_day||day<item.first_order_day){item.first_order_day=day;item.first_order_at=day+' '+time}
    if(day>item.last_order_day){item.last_order_day=day;item.last_order_at=day+' '+time}
    const date=validDay(day)?new Date(day+'T12:00:00Z'):null,weekday=date?weekdayNames[date.getUTCDay()]:'Não informado';
    item.weekdays[weekday]=(item.weekdays[weekday]||0)+1;
    const hour=time.slice(0,2)||'--';item.hours[hour]=(item.hours[hour]||0)+1;
    if(includeOrder)item.orders.push({order_key:o.order_key,general_number:o.general_number,day,time,amount_cents:amount,origin_type:o.origin_type||'',destination_details:o.destination_details||'',payment_status:o.payment_status||'',items:parse(o.items_json).map(x=>`${Number(x.quantity||1)}x ${t(x.name||'Item',120)}`).join(' | ')});
    map.set(phone,item);return item;
  };
  for(const o of (result.results||[])){
    const profile=add(all,o,false);if(profile){
      const inPeriod=String(o.day||'')>=s&&String(o.day||'')<=en;
      if(inPeriod&&(!filter||profile.phone_key===filter))add(period,o,true);
    }
  }
  const writes=[...all.values()].map(item=>e.ORDER_DB.prepare(`INSERT INTO customer_profiles(phone_key,phone_display,customer_name,first_order_day,last_order_day,first_order_at,last_order_at,orders_count,spent_cents,updated_at_utc)
    VALUES(?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(phone_key) DO UPDATE SET phone_display=excluded.phone_display,customer_name=excluded.customer_name,first_order_day=excluded.first_order_day,last_order_day=excluded.last_order_day,first_order_at=excluded.first_order_at,last_order_at=excluded.last_order_at,orders_count=excluded.orders_count,spent_cents=excluded.spent_cents,updated_at_utc=CURRENT_TIMESTAMP`).bind(item.phone_key,item.phone,item.customer_name||'',item.first_order_day,item.last_order_day,item.first_order_at,item.last_order_at,item.orders_count,item.spent_cents));
  for(let i=0;i<writes.length;i+=50)if(writes.length)await e.ORDER_DB.batch(writes.slice(i,i+50));
  const customers=[...period.values()].map(item=>({...item,orders:item.orders.sort((a,b)=>(b.day+' '+b.time).localeCompare(a.day+' '+a.time))})).sort((a,b)=>b.spent_cents-a.spent_cents||b.orders_count-a.orders_count||a.phone.localeCompare(b.phone));
  return J({ok:true,start:s,end:en,phone:filter||'',customers,totals:{customers:customers.length,orders:customers.reduce((sum,item)=>sum+item.orders_count,0),spent_cents:customers.reduce((sum,item)=>sum+item.spent_cents,0),registered_phones:all.size}},200,h);
 }
 if(u.pathname==="/management-analytics"&&q.method==="GET"){
  let s=t(u.searchParams.get("start")||B().day,10),en=t(u.searchParams.get("end")||B().day,10),r=await e.ORDER_DB.prepare("SELECT * FROM orders WHERE day BETWEEN ? AND ? AND COALESCE(record_state,'active')='active' ORDER BY day,general_number").bind(s,en).all(),os=r.results||[],cm=await costMap(e.ORDER_DB),rev=0,cogs=0,courtesyCount=0,courtesyCost=0,skewerCost=0,prod={},hours={},days={},orig={},weather={},pairs={};
  for(const o of os){let it=parse(o.items_json),sale=f123CashSaleValue(o);if(!Array.isArray(it))it=[];
    if(f123CashMethodKey(o.payment_status)==='gratuito'){
      const compCost=c(o.complimentary_cost_cents);
      courtesyCount++;courtesyCost+=compCost;cogs+=compCost;
      if(!sale)continue;
      const paidItems=parse(o.payment_allocations_json).filter(payment=>!payment.complimentary).flatMap(payment=>payment.items||[]);
      it=paidItems.map(line=>({...it[line.item_index], name:line.name,quantity:line.quantity,unit_amount:line.unit_amount}));
    }
    rev+=sale;let names=[],dayCogs=0,dayQty=0;for(const i of it){let n=t(i.name||"Item",120),qv=Math.max(1,Number(i.quantity||1)),sell=Number(i.unit_amount||0),skewer=f124SkewerUnitCost(i),uc=skewer||Number(cm[n]||0),tc=uc*qv;cogs+=tc;dayCogs+=tc;dayQty+=qv;skewerCost+=skewer*qv;names.push(n);prod[n]??={qty:0,revenue:0,cost:0};prod[n].qty+=qv;prod[n].revenue+=sell*qv;prod[n].cost+=tc}let hh=String(o.created_at_local||"").slice(0,2)||"00";hours[hh]??={orders:0,revenue:0};hours[hh].orders++;hours[hh].revenue+=sale;let dd=o.day||"";days[dd]??={orders:0,revenue:0,cogs:0,quantity:0,profit:0};days[dd].orders++;days[dd].revenue+=sale;days[dd].cogs+=dayCogs;days[dd].quantity+=dayQty;days[dd].profit=days[dd].revenue-days[dd].cogs;let og=o.origin_type||"Outro";orig[og]??={orders:0,revenue:0};orig[og].orders++;orig[og].revenue+=sale;let w=parse(o.weather_json||"{}"),wc=w.condition||"Sem registro";weather[wc]??={orders:0,revenue:0,temp_sum:0,temp_n:0};weather[wc].orders++;weather[wc].revenue+=sale;if(Number.isFinite(Number(w.temperature))){weather[wc].temp_sum+=Number(w.temperature);weather[wc].temp_n++}names=[...new Set(names)];for(let a=0;a<names.length;a++)for(let b=a+1;b<names.length;b++){let pk=[names[a],names[b]].sort().join(" + ");pairs[pk]=(pairs[pk]||0)+1}}
  let months=[...new Set(os.map(o=>String(o.day||"").slice(0,7)).filter(Boolean))],op={personnel_cents:0,maintenance_cents:0,depreciation_cents:0,other_fixed_cents:0,taxes_pct:0,card_fees_pct:0,platform_fees_pct:0,waste_pct:0,other_variable_pct:0};for(const mk of months){let x=await e.ORDER_DB.prepare("SELECT * FROM operating_costs WHERE month_key=?").bind(mk).first();if(x){for(const k of["personnel_cents","maintenance_cents","depreciation_cents","other_fixed_cents"])op[k]+=Number(x[k]||0);for(const k of["taxes_pct","card_fees_pct","platform_fees_pct","waste_pct","other_variable_pct"])op[k]+=Number(x[k]||0)/(months.length||1)}}let fixed=op.personnel_cents+op.maintenance_cents+op.depreciation_cents+op.other_fixed_cents,vpct=op.taxes_pct+op.card_fees_pct+op.platform_fees_pct+op.waste_pct+op.other_variable_pct,variable=Math.round(rev*vpct/100),profit=rev-cogs-fixed-variable;return J({ok:true,summary:{orders:os.filter(o=>f123CashSaleValue(o)>0).length,revenue_cents:rev,cogs_cents:cogs,skewer_cost_cents:skewerCost,complimentary_orders:courtesyCount,complimentary_cost_cents:courtesyCost,fixed_cents:fixed,variable_cents:variable,profit_cents:profit,margin_pct:rev?profit/rev*100:0,ticket_cents:rev/(os.filter(o=>f123CashSaleValue(o)>0).length||1)},by_product:prod,by_hour:hours,by_day:days,by_origin:orig,by_weather:weather,basket_pairs:pairs,operating:op},200,h)}
 if(u.pathname==="/cash-items"&&q.method==="GET"){await ensureCashSchema(e);let r=await e.ORDER_DB.prepare("SELECT * FROM cash_items ORDER BY category,name").all();return J({ok:true,items:r.results||[]},200,h)}
 if(u.pathname==="/cash-items"&&q.method==="PATCH"){await ensureCashSchema(e);let b=await q.json(),items=Array.isArray(b.items)?b.items:[];for(const x of items)await e.ORDER_DB.prepare("UPDATE cash_items SET price_cents=?,active=?,public_active=?,category=?,updated_at_utc=CURRENT_TIMESTAMP WHERE item_key=?").bind(c(x.price_cents),x.active===false?0:1,x.public_active===false?0:1,t(x.category||"Outros",80),t(x.item_key,100)).run();let r=await e.ORDER_DB.prepare("SELECT * FROM cash_items ORDER BY category,name").all();return J({ok:true,items:r.results||[]},200,h)}
 if(u.pathname==="/cash-counter-order"&&q.method==="POST"){await ensureOrdersSchema(e);await ensureCashSchema(e);let b=await q.json().catch(()=>({})),items=Array.isArray(b.items)?b.items:[];if(!items.length)return J({ok:false,erro:"Selecione pelo menos um item de balcão."},400,h);items=items.map(x=>({name:t(x.name,120),quantity:Math.max(1,Math.round(Number(x.quantity)||1)),unit_amount:c(x.unit_amount),description:"Venda de balcão",image:t(x.image||"",300)}));if(items.some(x=>!x.name||x.unit_amount<=0))return J({ok:false,erro:"Existe item de balcão sem preço definido."},400,h);let n=B();await e.ORDER_DB.prepare("INSERT OR IGNORE INTO order_counters(day,global_seq,mesa_seq,quarto_seq,retirada_seq,entrega_seq,balcao_seq) VALUES(?,0,0,0,0,0,0)").bind(n.day).run();await e.ORDER_DB.prepare("UPDATE order_counters SET global_seq=global_seq+1,balcao_seq=balcao_seq+1 WHERE day=?").bind(n.day).run();let seq=await e.ORDER_DB.prepare("SELECT global_seq,balcao_seq FROM order_counters WHERE day=?").bind(n.day).first(),g=Number(seq.global_seq),on=Number(seq.balcao_seq),k=key(n.day,g),subtotal=items.reduce((s,x)=>s+x.unit_amount*x.quantity,0),paid=b.finalize===true,pm=t(b.payment_method||"Balcão",120),customer=t(b.customer_name||"Cliente balcão",120)||"Cliente balcão";await e.ORDER_DB.prepare("INSERT INTO orders(order_key,day,general_number,origin_number,origin_type,origin_code,created_at_local,customer_name,customer_phone,destination_details,destination_meta_json,weather_json,items_json,subtotal_cents,freight_cents,total_cents,payment_method,production_status,payment_status,delivery_status,record_state,production_started_at_utc,ready_at_utc,paid_at_utc,delivered_at_utc) VALUES(?,?,?,?,?,'B',?,?,?,?,?,'{}',?,?,0,?,?,?,?,?,'active',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,?,?)").bind(k,n.day,g,on,"Balcao",n.time,customer,t(b.customer_phone||"",80),"Balcão",JSON.stringify({type:"Balcao"}),JSON.stringify(items),subtotal,subtotal,pm,"pronto",paid?"pago":"pendente","entregue",paid?new Date().toISOString().replace("T"," ").slice(0,19):null,paid?new Date().toISOString().replace("T"," ").slice(0,19):null).run();await snapshotCosts(e,k,items);let r=await e.ORDER_DB.prepare("SELECT * FROM orders WHERE order_key=?").bind(k).first();return J({ok:true,order:row(r),message:paid?"Venda de balcão finalizada.":"Pedido de balcão iniciado."},200,h)}
 const deliverMatch=u.pathname.match(/^\/staff-orders\/([^/]+)\/deliver-items$/);
 if(deliverMatch&&q.method==="POST")return await deliverOrderItems(e.ORDER_DB,decodeURIComponent(deliverMatch[1]),await q.json().catch(()=>({})),h);
 if(u.pathname==="/order-sequence"&&q.method==="POST"){let b=await q.json().catch(()=>({})),ty=String(b.type||"").trim(),m=O[ty];if(!m)return J({ok:false,erro:"Tipo de pedido invalido."},400,h);let n=B(),x=await e.ORDER_DB.batch([e.ORDER_DB.prepare("INSERT OR IGNORE INTO order_counters(day,global_seq,mesa_seq,quarto_seq,retirada_seq,entrega_seq,balcao_seq) VALUES(?,0,0,0,0,0,0)").bind(n.day),e.ORDER_DB.prepare("UPDATE order_counters SET global_seq=global_seq+1,mesa_seq=mesa_seq+?,quarto_seq=quarto_seq+?,retirada_seq=retirada_seq+?,entrega_seq=entrega_seq+?,balcao_seq=balcao_seq+? WHERE day=?").bind(ty==="Mesa"?1:0,ty==="Quarto"?1:0,ty==="Retirada"?1:0,ty==="Entrega"?1:0,ty==="Balcao"?1:0,n.day),e.ORDER_DB.prepare("SELECT * FROM order_counters WHERE day=?").bind(n.day)]),r=x?.[2]?.results?.[0];return J({ok:true,day:n.day,general_number:Number(r.global_seq),origin_number:Number(r[m[0]]),origin_type:ty,origin_code:m[1],origin_label:m[2],origin_color:m[3],created_at_local:n.time,estimate_min:25,estimate_max:35,estimate_text:"25-35 min"},200,h)}
 if(u.pathname==="/submit-order"&&q.method==="POST"){
   let b=await q.json().catch(()=>({})),ty=String(b?.destination?.type||"").trim(),m=O[ty];
   const contact=f128DuplicatePhone(b?.customer?.phone);
   const hotelQr=b?.destination?.meta?.from_hotel_qr===true;
   const scheduled=b?.scheduled_for!=null;
   const phoneRequired=hotelQr||scheduled||!['Mesa','Balcao'].includes(ty);
   if(phoneRequired&&!contact)return J({ok:false,code:'PHONE_REQUIRED',erro:'Informe um telefone válido com DDD para concluir o pedido.'},400,h);
   b.customer={...(b.customer||{}),phone:contact||''};
   if(b.destination?.type==='Mesa'){
     const phonePart=contact?` • WhatsApp: ${contact}`:'';
     const destinationMeta=b.destination.meta&&typeof b.destination.meta==='object'?b.destination.meta:{};
     const tableNumber=Number(destinationMeta.table_number||destinationMeta.qr_table||destinationMeta.table||0);
     const tableLabel=/^(?:[1-9]|10)$/.test(String(tableNumber))?`Mesa ${tableNumber}`:'Mesa Livre';
     b.destination={...b.destination,details:`${tableLabel}${phonePart}`,meta:{...destinationMeta,table:tableLabel,table_label:tableLabel,...(tableNumber?{table_number:tableNumber,qr_table:tableNumber}:{}),...(contact?{phone:contact}:{})}};
   }
    await f128ValidateJuicePricing(e.ORDER_DB,b);
    await f124ResolveSkewerOrder(e.ORDER_DB,b);
   const scheduledPix=b.scheduled_for==null ? null : await prepareScheduledPix(b,h);
   if(scheduledPix?.response)return scheduledPix.response;
   if(scheduledPix){
     const found=await findScheduledPixOrder(e.ORDER_DB,scheduledPix.requestId);
     if(found){
       const result=await scheduledPixOrderResult(e,found,scheduledPix,h);
       deferWhatsappOrder(ctx,e,found.order_key,['pix'],u.origin);
       return result;
     }
   }
   const admission=await assessScheduledOrder(e,b,h);
   if(admission.response)return admission.response;
   if(!m)return J({ok:false,erro:"Tipo de pedido invalido."},400,h);
   const duplicate=await f128RecentDuplicateOrder(e.ORDER_DB,b);
   if(duplicate&&!b.duplicate_confirmation){
     return J({ok:false,code:'DUPLICATE_PENDING',erro:'Já existe um pedido idêntico em produção.',existing_order:{general_number:duplicate.general_number,origin_type:duplicate.origin_type,created_at_local:duplicate.created_at_local,scheduled_day:duplicate.scheduled_day,scheduled_time:duplicate.scheduled_time}},409,h);
   }
   let n=B(),x=await e.ORDER_DB.batch([
    e.ORDER_DB.prepare("INSERT OR IGNORE INTO order_counters(day,global_seq,mesa_seq,quarto_seq,retirada_seq,entrega_seq,balcao_seq) VALUES(?,0,0,0,0,0,0)").bind(n.day),
    e.ORDER_DB.prepare("UPDATE order_counters SET global_seq=global_seq+1,mesa_seq=mesa_seq+?,quarto_seq=quarto_seq+?,retirada_seq=retirada_seq+?,entrega_seq=entrega_seq+?,balcao_seq=balcao_seq+? WHERE day=?").bind(ty==="Mesa"?1:0,ty==="Quarto"?1:0,ty==="Retirada"?1:0,ty==="Entrega"?1:0,ty==="Balcao"?1:0,n.day),
    e.ORDER_DB.prepare("SELECT * FROM order_counters WHERE day=?").bind(n.day)
   ]),seq=x?.[2]?.results?.[0];
   let identity={day:n.day,general_number:Number(seq.global_seq),origin_number:Number(seq[m[0]]),origin_type:ty,origin_code:m[1],origin_label:m[2],origin_color:m[3],created_at_local:n.time,estimate_min:25,estimate_max:35,estimate_text:"25-35 min"};
   b.order_identity=identity;
   const payer=detachWhatsappPayer(b);
   if(scheduledPix){
     const saved=await I(e,b,null,{...admission.schedule,...scheduledPix});
     const order=await findScheduledPixOrder(e.ORDER_DB,scheduledPix.requestId);
     if(order?.order_key===saved.k && ctx?.waitUntil)ctx.waitUntil(snapshotCosts(e,saved.k,b.items));
     const result=await scheduledPixOrderResult(e,order,scheduledPix,h);
     deferWhatsappOrder(ctx,e,saved.k,['pix'],u.origin);
     return result;
   }
   let saved=await I(e,b);if(ctx&&ctx.waitUntil)ctx.waitUntil(snapshotCosts(e,saved.k,Array.isArray(b.items)?b.items:[]));const whatsappStartRef=await createWhatsappOrderThread(e,saved.k);deferWhatsappOrder(ctx,e,saved.k,[],u.origin,payer);const savedOrder=await e.ORDER_DB.prepare("SELECT tracking_token FROM orders WHERE order_key=?").bind(saved.k).first();return J({ok:true,...identity,order_key:saved.k,tracking_token:savedOrder?.tracking_token||'',whatsapp_start_ref:whatsappStartRef,scheduled_for:admission.schedule||null},200,h)
  }
  if(u.pathname==="/orders"&&q.method==="POST"){const b=await q.json();if(b.scheduled_for!=null)return scheduledPixInvalid("Finalize pedidos agendados pelo Pix no cardápio.",h);await f128ValidateJuicePricing(e.ORDER_DB,b);await f124ResolveSkewerOrder(e.ORDER_DB,b);let r=await I(e,b);return J({ok:true,order_key:r.k},200,h)}
 if(u.pathname==="/staff-orders/retroactive-catalog"&&q.method==="GET"){
   await ensureCashSchema(e);await ensureBillingSchema(e);
   const items=await f124RetroactiveCatalog(e.ORDER_DB),companies=await f124RetroactiveCompanies(e.ORDER_DB);
   return J({ok:true,items:items.map(item=>({id:item.id,name:item.name,category:item.category,price_cents:item.price_cents,image:item.image||'',kind:item.kind||'',options:item.options||[],variants:item.variants||{},flavors:item.flavors||[],milk_fee_cents:Number(item.milk_fee_cents||0),kitchen_item:item.kitchen_item!==false})),companies},200,h);
 }
 if(u.pathname==="/staff-orders/retroactive"&&q.method==="POST"){
   try{
     const body=await q.json().catch(()=>null),order=await f124RetroactiveCreate(e,body);
     return J({ok:true,order},200,h);
   }catch(error){if(error?.paymentStatus)return J({ok:false,erro:error.message},error.paymentStatus,h);throw error}
 }
 if(u.pathname==="/staff-orders"&&q.method==="GET"){let s=u.searchParams.get("start"),en=u.searchParams.get("end"),d=u.searchParams.get("day")||B().day,inc=u.searchParams.get("include_cancelled")==="1",w=inc?"1=1":"COALESCE(record_state,'active')='active'",st=s&&en?e.ORDER_DB.prepare("SELECT * FROM orders WHERE day BETWEEN ? AND ? AND "+w+" ORDER BY day,general_number LIMIT 10000").bind(s,en):e.ORDER_DB.prepare("SELECT * FROM orders WHERE (day=? OR (?=0 AND COALESCE(record_state,'active')='active' AND (COALESCE(payment_status,'') NOT IN ('pago','gratuito') OR COALESCE(payment_paid_cents,0)<COALESCE(total_cents,0)))) AND "+w+" ORDER BY day,general_number LIMIT 10000").bind(d,Number(u.searchParams.has("day"))),r=await st.all();return J({ok:true,orders:await withRoomWhatsappStatus(e,await staffOrdersWithWhatsappReceipts(e,await staffOrdersWithPixReview(e,r.results||[])))},200,h)}
 if(u.pathname==="/staff-archive"&&q.method==="GET"){let s=u.searchParams.get("start"),en=u.searchParams.get("end"),ac=u.searchParams.get("action"),w=["1=1"],b=[];if(s&&en){w.push("o.day BETWEEN ? AND ?");b.push(s,en)}if(ac){w.push("a.action=?");b.push(ac)}let r=await e.ORDER_DB.prepare("SELECT a.* FROM order_archive a JOIN orders o ON o.order_key=a.order_key WHERE "+w.join(" AND ")+" ORDER BY archived_at_utc DESC LIMIT 10000").bind(...b).all();return J({ok:true,archive:(r.results||[]).map(a=>{let s={};try{s=JSON.parse(a.snapshot_json)}catch{}return{...s,archive_action:a.action,archive_responsible_name:a.responsible_name,archive_reason:a.reason,archived_at_utc:a.archived_at_utc,archived_original:true}})},200,h)}

  const cancelledReactivation=u.pathname.match(/^\/staff-orders\/([^/]+)\/reactivate-cancelled$/);
  if(cancelledReactivation&&q.method==="POST"){
    return await reactivateCancelledOrder(e.ORDER_DB,decodeURIComponent(cancelledReactivation[1]),await q.json().catch(()=>({})),h);
  }

 let im=u.pathname.match(/^\/staff-orders\/(.+)\/(inactivate|reactivate)$/);
 if(im&&q.method==="POST"){
   let k=decodeURIComponent(im[1]),act=im[2],b=await q.json().catch(()=>({})),old=await e.ORDER_DB.prepare("SELECT * FROM orders WHERE order_key=?").bind(k).first();
   if(!old)return J({ok:false,erro:"Pedido nao encontrado."},404,h);
   if(act==="inactivate"){
     let a=audit(b);if((old.record_state||"active")!=="active")return J({ok:false,erro:"Somente pedido ativo pode ser inativado."},409,h);
     await arch(e,old,"inactivate",a.n,a.r);
     await e.ORDER_DB.prepare("UPDATE orders SET record_state='inactive',inactivated_at_utc=CURRENT_TIMESTAMP,inactivated_by=?,inactive_reason=?,updated_at_utc=CURRENT_TIMESTAMP WHERE order_key=?").bind(a.n,a.r,k).run();
   }else{
     if(old.record_state!=="inactive")return J({ok:false,erro:"Somente pedido inativo pode ser reativado por esta operação."},409,h);
     let name=t(b.responsible_name||"Operador",120),reason=t(b.reason||"Reativação do pedido",1000);
     await arch(e,old,"reactivate",name,reason);
     await e.ORDER_DB.prepare("UPDATE orders SET record_state='active',inactivated_at_utc=NULL,inactivated_by=NULL,inactive_reason=NULL,updated_at_utc=CURRENT_TIMESTAMP WHERE order_key=?").bind(k).run();
   }
   let r=await e.ORDER_DB.prepare("SELECT * FROM orders WHERE order_key=?").bind(k).first();return J({ok:true,order:row(r)},200,h)
 }
 let m=u.pathname.match(/^\/staff-orders\/(.+)\/(edit|cancel|cash-add)$/);if(m&&q.method==="POST"){let k=decodeURIComponent(m[1]),act=m[2],b=await q.json().catch(()=>({})),a=audit(b),old=await e.ORDER_DB.prepare("SELECT * FROM orders WHERE order_key=?").bind(k).first();if(!old)return J({ok:false,erro:"Pedido nao encontrado."},404,h);if((old.record_state||"active")!=="active")return J({ok:false,erro:"Pedido cancelado nao pode ser alterado."},409,h);if(act!=="cancel"&&scheduledPixRequired(old))return scheduledPixEditResponse(h);if(act!=="cancel"&&f123CashMethodKey(old.payment_status)==="gratuito")return J({ok:false,erro:"O pedido já foi encerrado como Gratuito."},409,h);if(act==="edit")b.items=f124PreserveSkewerItems(old.items_json,b.items);
    if(act==="cash-add"&&Array.isArray(b.items)&&b.items.some(f124IsSkewer))throw paymentError("Use os itens do cardápio no Caixa para acrescentar espetinhos.",409);
    const cancelledAt=act==="cancel"?actionDateUtc(b.cancelled_day||B().day,"data do cancelamento"):null;
    await arch(e,old,act,a.n,a.r);if(act==="cancel"){await e.ORDER_DB.prepare("UPDATE orders SET record_state='cancelled',cancelled_at_utc=?,cancelled_by=?,cancel_reason=?,updated_at_utc=CURRENT_TIMESTAMP WHERE order_key=?").bind(cancelledAt,a.n,a.r,k).run()}else{let items=act==="cash-add"?parse(old.items_json):Array.isArray(b.items)?b.items:[];if(act==="cash-add"){for(const x of (b.items||[]))items.push({name:t(x.name,120),quantity:Math.max(1,Number(x.quantity||1)),unit_amount:c(x.unit_amount),description:"Incluído no caixa",image:""})}if(!items.length)return J({ok:false,erro:"Pedido sem itens."},400,h);let subtotal=items.reduce((s,x)=>s+c(x.unit_amount)*Math.max(1,Number(x.quantity||1)),0),freight=act==="cash-add"?c(old.freight_cents):c(b.freight_cents),total=subtotal+freight;await e.ORDER_DB.prepare("UPDATE orders SET customer_name=?,destination_details=?,items_json=?,subtotal_cents=?,freight_cents=?,total_cents=?,payment_method=?,edit_count=COALESCE(edit_count,0)+1,last_edit_at_utc=CURRENT_TIMESTAMP,updated_at_utc=CURRENT_TIMESTAMP WHERE order_key=?").bind(t(b.customer_name||old.customer_name,120),t(b.destination_details||old.destination_details,800),JSON.stringify(items),subtotal,freight,total,t(b.payment_method||old.payment_method,120),k).run()}let r=await e.ORDER_DB.prepare("SELECT * FROM orders WHERE order_key=?").bind(k).first();return J({ok:true,order:row(r),archived:true},200,h)}

 const cashF123Response=await f123CashRoute(q,e,u,h,ctx);
 if(cashF123Response)return cashF123Response;
 if(u.pathname==="/staff-orders/payment-group"&&q.method==="POST"){
   const body=await q.json().catch(()=>null);
   if(!body||typeof body!=="object"||Array.isArray(body))return J({ok:false,erro:"Dados do pagamento inválidos."},400,h);
   try{
     if(f123CashMethodKey(body.payment_method)==="faturamento")await ensureBillingSchema(e);
     const result=await createPaymentGroup(e.ORDER_DB,body);
     for(const order of result.orders){
       if(scheduledPixRequired(order) && !scheduledPixPending(order))deferWhatsappOrder(ctx,e,order.order_key,['scheduled'],u.origin);
     }
     return J({ok:true,...result},200,h)
   }
   catch(error){if(error.paymentStatus)return J({ok:false,erro:error.message},error.paymentStatus,h);throw error}
 }
 const paymentGroupPath=u.pathname.match(/^\/staff-orders\/payment-group\/([a-z0-9_-]{16,80})$/i);
 if(paymentGroupPath&&q.method==="GET"){
   await ensurePaymentGroupSchema(e.ORDER_DB);
   const found=await savedPaymentGroup(e.ORDER_DB,paymentGroupPath[1]);
   return found?J({ok:true,group:parse(found.group_json)},200,h):J({ok:false,erro:"Pagamento agrupado não encontrado."},404,h);
 }

 let ppm=u.pathname.match(/^\/staff-orders\/([^/]+)\/partial-payment$/);
 if(ppm&&q.method==="POST"){
   let k=decodeURIComponent(ppm[1]),b=await q.json().catch(()=>({})),
       old=await e.ORDER_DB.prepare("SELECT * FROM orders WHERE order_key=?").bind(k).first();
   if(!old)return J({ok:false,erro:"Pedido nao encontrado."},404,h);
   if(scheduledPixRequired(old))return scheduledPixInvalid("Confirme o Pix integral do agendamento pelo Caixa.",h,"SCHEDULED_PIX_CASH",409);
   if((old.record_state||"active")!=="active")return J({ok:false,erro:"Pedido cancelado nao pode receber pagamento."},409,h);
   if(f123CashMethodKey(b.payment_method)==="gratuito")return J({ok:false,erro:"Registre Gratuito para todo o saldo restante pelo Caixa."},409,h);
   if(f123CashSettled(old))return J({ok:false,erro:"O pedido já foi pago. Atualize a fila."},409,h);

   let items=parse(old.items_json||"[]"),alloc=parse(old.payment_allocations_json||"[]");
   if(!Array.isArray(alloc))alloc=[];
   let used={};
   for(const p of alloc){
     for(const ln of (p.items||[])){
       let ix=Number(ln.item_index),qtd=Math.max(0,Number(ln.quantity||0));
       used[ix]=(used[ix]||0)+qtd;
     }
   }

   let sel=Array.isArray(b.items)?b.items:[],lines=[],pickedIndexes=new Set(),amount=0;
   for(const x of sel){
     let ix=Number(x.item_index),qtd=Math.max(0,Math.floor(Number(x.quantity||0)));
     if(!Number.isInteger(ix)||ix<0||ix>=items.length||qtd<=0)continue;
     if(pickedIndexes.has(ix))return J({ok:false,erro:"Selecione cada item uma única vez."},400,h);
     pickedIndexes.add(ix);
     let it=items[ix],max=Math.max(0,Math.floor(Number(it.quantity||1))-(used[ix]||0));
     if(qtd>max)return J({ok:false,erro:"Quantidade selecionada maior que a quantidade ainda pendente de "+t(it.name||"item",80)+"."},400,h);
     let unit=c(it.unit_amount),lineTotal=unit*qtd;
     lines.push({item_index:ix,name:t(it.name||"Item",120),quantity:qtd,unit_amount:unit,total_cents:lineTotal});
     amount+=lineTotal;
   }
   if(!lines.length)return J({ok:false,erro:"Selecione pelo menos um item para pagamento."},400,h);

   let paidBefore=Number(old.payment_paid_cents||0);
   if(!paidBefore&&alloc.length)paidBefore=alloc.reduce((s,p)=>s+Number(p.amount_cents||0),0);
   let total=Number(old.total_cents||0),remainingBefore=Math.max(0,total-paidBefore);

   // Se todos os itens restantes forem selecionados, inclui automaticamente qualquer diferença
   // remanescente do pedido, como frete, no último pagamento.
   let allRemainingSelected=true;
   for(let ix=0;ix<items.length;ix++){
     let available=Math.max(0,Math.floor(Number(items[ix].quantity||1))-(used[ix]||0));
     let picked=lines.filter(z=>z.item_index===ix).reduce((s,z)=>s+z.quantity,0);
     if(picked<available){allRemainingSelected=false;break}
   }
   let extra=allRemainingSelected?Math.max(0,remainingBefore-amount):0;
   amount+=extra;
   if(amount<=0||amount>remainingBefore)return J({ok:false,erro:"Valor do pagamento invalido."},400,h);

   let seq=alloc.length+1,paymentDateUtc=actionDateUtc(b.payment_date||B().day,"data do pagamento"),now=paymentDateUtc.replace("T"," ").slice(0,19),registeredAtUtc=new Date().toISOString(),
       fiscalRequested=b.fiscal_requested===true,
       fiscalData=(b.fiscal_data&&typeof b.fiscal_data==="object")?b.fiscal_data:{},
       payment={
         payment_id:"P"+seq,
         sequence:seq,
         created_at_utc:paymentDateUtc,
         registered_at_utc:registeredAtUtc,
         payment_date:paymentDateUtc.slice(0,10),
         payment_method:t(b.payment_method||"Dinheiro",80),
         items:lines,
         extra_cents:extra,
         amount_cents:amount,
         fiscal_requested:fiscalRequested,
         fiscal_status:fiscalRequested?"solicitada":"nao_solicitada",
         fiscal_data:fiscalData
       };
   alloc.push(payment);
   let paidNow=paidBefore+amount,status=paidNow>=total?"pago":"parcial";
   const allocationJson=JSON.stringify(alloc);
   if(allocationJson.length>100000)return J({ok:false,erro:"O histórico de pagamentos atingiu o limite permitido."},409,h);
   const guard=PAYMENT_ORDER_SNAPSHOT_FIELDS.map(field=>field+" IS ?").join(" AND ");
   const write=await e.ORDER_DB.prepare(PAYMENT_WRITE_SQL+" AND "+guard)
     .bind(allocationJson,paidNow,status,status,paymentDateUtc,k,...PAYMENT_ORDER_SNAPSHOT_FIELDS.map(field=>old[field]??null)).run();
   if(write.meta?.changes!==1)return J({ok:false,erro:"O pedido mudou. Atualize a fila antes de confirmar o pagamento."},409,h);

   let r=await e.ORDER_DB.prepare("SELECT * FROM orders WHERE order_key=?").bind(k).first();
   return J({ok:true,order:row(r),payment,remaining_cents:Math.max(0,total-paidNow)},200,h)
 }
 const roomRelease=await releaseRoomProduction(q,e,u,h,ctx);
 if(roomRelease)return roomRelease;
 const kitchenReady=await kitchenReadyRoute(q,e,u,h,ctx);
 if(kitchenReady)return kitchenReady;
 let pth=u.pathname.match(/^\/staff-orders\/(.+)$/);if(pth&&q.method==="PATCH"){let k=decodeURIComponent(pth[1]),b=await q.json(),old=await e.ORDER_DB.prepare("SELECT * FROM orders WHERE order_key=?").bind(k).first();if(!old)return J({ok:false,erro:"Pedido nao encontrado."},404,h);if((b.payment_status==="gratuito")||(f123CashMethodKey(old.payment_status)==="gratuito"&&(b.payment_status||Array.isArray(b.items))))return J({ok:false,erro:"O pedido já foi encerrado como Gratuito."},409,h);if(scheduledPixRequired(old)&&Array.isArray(b.items))return scheduledPixEditResponse(h);if(scheduledPixPending(old)&&(b.production_status||b.delivery_status))return scheduledPixRequiredResponse(h);if(scheduledPixRequired(old)&&b.payment_status&&b.payment_status!==old.payment_status)return scheduledPixInvalid("Confirme o recebimento integral do Pix pelo Caixa.",h,"SCHEDULED_PIX_CASH",409);if(b.production_status&&roomReleasePending(old))return roomReleaseRequiredResponse(h);let f=[],v=[];if(Array.isArray(b.items)){b.items=f124PreserveSkewerItems(old.items_json,b.items);f.push("items_json=?");v.push(JSON.stringify(b.items).slice(0,100000))}if(b.production_status&&old.production_status!==b.production_status){f.push("production_status=?");v.push(b.production_status);if(b.production_status==="pronto"){f.push("production_started_at_utc=COALESCE(production_started_at_utc,created_at_utc)");f.push("ready_at_utc=COALESCE(ready_at_utc,CURRENT_TIMESTAMP)")}}if(b.payment_status&&old.payment_status!==b.payment_status){f.push("payment_status=?");v.push(b.payment_status);if(b.payment_status==="pago"){f.push("paid_at_utc=?");v.push(actionDateUtc(b.payment_date||B().day,"data do pagamento"))}}if(b.delivery_status&&old.delivery_status!==b.delivery_status){f.push("delivery_status=?");v.push(b.delivery_status);if(b.delivery_status==="entregue")f.push("delivered_at_utc=COALESCE(delivered_at_utc,CURRENT_TIMESTAMP)")}if(f.length){f.push("updated_at_utc=CURRENT_TIMESTAMP");v.push(k);await e.ORDER_DB.prepare("UPDATE orders SET "+f.join(",")+" WHERE order_key=?").bind(...v).run()}let r=await e.ORDER_DB.prepare("SELECT * FROM orders WHERE order_key=?").bind(k).first();if(r?.production_status==="pronto"&&old.production_status!=="pronto")deferWhatsappOrder(ctx,e,k,["ready"],u.origin);return J({ok:true,order:row(r)},200,h)}
 if(u.pathname==="/checkout"&&q.method==="POST"){const b=await q.json();if(b.scheduled_for!=null)return scheduledPixInvalid("Finalize pedidos agendados pelo Pix no cardápio.",h);await f128ValidateJuicePricing(e.ORDER_DB,b);await f124ResolveSkewerOrder(e.ORDER_DB,b);if(!e.PAGBANK_TOKEN)return J({ok:false,erro:"PAGBANK_TOKEN nao configurado."},500,h);let it=(b.items||[]).map((x,i)=>({reference_id:String(x.reference_id||i+1),name:String(x.name||"").slice(0,100),quantity:Number(x.quantity||1),unit_amount:c(x.unit_amount)})),su=it.reduce((s,x)=>s+x.unit_amount*x.quantity,0),fr=c(b.freight_cents),to=c(b.total_cents);if(to!==su+fr)return J({ok:false,erro:"O valor total do pedido nao confere."},400,h);let wb=u.protocol+"//"+u.host,pl={reference_id:String(b.reference_id||("SEABRA-"+Date.now())),items:it,additional_amount:fr,payment_methods:[{type:"CREDIT_CARD"}],customer_modifiable:true,soft_descriptor:"SEABRA REST",redirect_url:A[0],return_url:A[0],notification_urls:[wb+"/pagbank-webhook"],payment_notification_urls:[wb+"/pagbank-webhook"]},rr=await fetch(P+"/checkouts",{method:"POST",headers:{Authorization:"Bearer "+e.PAGBANK_TOKEN,"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify(pl)}),d=await rr.json().catch(()=>({}));if(!rr.ok)return J({ok:false,erro:"O PagBank recusou o checkout.",detalhe:d},rr.status,h);let l=Array.isArray(d.links)?d.links.find(x=>String(x.rel||"").toUpperCase()==="PAY")?.href:null;b.payment_method="Cartao PagBank";try{await I(e,b,String(d.id||""))}catch{}return J({ok:true,checkout_id:d.id,payment_url:l},200,h)}
   if(u.pathname==="/pagbank-pix-webhook"&&q.method==="POST")return await seabraHandlePixWebhook(q,e,h);
  const scheduledStart=await startScheduledOrder(q,e,u,h,ctx);
  if(scheduledStart)return scheduledStart;
  const pixStaffResponse=await seabraStaffPixRoute(q,e,u,h);
  if(pixStaffResponse)return pixStaffResponse;
if(u.pathname==="/pagbank-webhook"&&q.method==="POST")return J({ok:true,recebido:true},200,h);
 return J({ok:false,erro:"Rota nao encontrada.",rota:u.pathname},404,h)
 }catch(err){
   if(err?.paymentStatus)return J({ok:false,erro:err.message},err.paymentStatus,h);
 return J({
     ok:false,
     versao:"GAMA F124",
     rota:u.pathname,
     etapa:INIT_STAGE,
     erro:String(err&&err.message||err)
   },500,h)
 }
},scheduled(_controller,e,ctx){
  ctx.waitUntil((async()=>{
    try { await processDailyClose(e); }
    finally { await scheduledWhatsappOrders(e); }
  })());
}};
export default seabraWorker;

