import { EsRequest } from "@/model/es/esRequest";
import { AbstractPageService } from "./pageService";

export class EsPageService extends AbstractPageService {

    protected buildPageSql(sql: string, start: number, limit: number): string {
        return EsRequest.build(sql, body => {
            body.from = start;
            body.size = limit;
        })
    }
    
}