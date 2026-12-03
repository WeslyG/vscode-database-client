import { AbstractPageService } from "./pageService";

export class MssqlPageService extends AbstractPageService {
    protected buildPageSql(sql: string, start: number, limit: number): string {
        // SQL Server pages with OFFSET/FETCH and refuses it without an ORDER BY, so a plain
        // SELECT gets one on the first column instead of failing at execution time.
        const normalized = sql.trim().replace(/;+\s*$/, "");
        const paginationSql = `OFFSET ${start} ROWS FETCH NEXT ${limit} ROWS ONLY`;
        const pagePattern = this.pageMatch();

        if (pagePattern.test(normalized)) {
            return normalized.replace(pagePattern, paginationSql);
        }
        const ordered = /\border\s+by\b/i.test(normalized)
            ? normalized
            : `${normalized} ORDER BY 1`;
        return `${ordered} ${paginationSql}`;
    }

    protected pageMatch() {
        return /\boffset\s+\d+\s+rows\s+fetch\s+next\s+(\d+)\s+rows\s+only\b/i;
    }
}
