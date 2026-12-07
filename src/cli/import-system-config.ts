import "dotenv/config";
import { Db } from "../common/core";
import { SystemConfigService } from "../service/system-config.service";

const db = new Db();
const write = process.argv.includes("--apply");
new SystemConfigService(db)
  .importEnvironment(!write)
  .then((result) => console.log(JSON.stringify(result)))
  .catch(() => {
    console.error(
      "Không thể nhập cấu hình. Kiểm tra migration, khóa mã hóa và định dạng ENV.",
    );
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
