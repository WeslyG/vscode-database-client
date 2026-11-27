import { ConnectionNode } from "../../model/database/connectionNode";
import { AbstractStatusService, DashBoardItem, DashBoardResponse } from "./abstractStatusService";
import * as dateFormat from 'date-format';

interface QueryResponse {
    Variable_name: string,
    Value: string
}

export class MysqlStatusService extends AbstractStatusService {

    private responseToObj(resArray: QueryResponse[]): Record<string, number | string> {
        const response: Record<string, number | string> = {}
        for (const res of resArray) {
            let value: number | string = parseInt(res.Value)
            if (isNaN(value)) {
                value = res.Value
            }
            response[res.Variable_name] = value
        }
        return response;
    }

    protected async onDashBoard(connectionNode: ConnectionNode): Promise<DashBoardResponse> {

        const now = dateFormat.asString('hh:mm:ss', new Date())

        const status = this.responseToObj((await connectionNode.execute("show global status ")));

        const sessions = await this.buildSession(status, now);
        const queries = await this.buildQueries(status, now);
        const traffic = await this.buildTraffic(status, now);

        return {
            sessions,
            queries,
            traffic
        };
    }

    private async buildTraffic(resposne: Record<string, number | string>, now: string): Promise<DashBoardItem[]> {
        return [
            { now, type: 'received', value: resposne.Bytes_received },
            { now, type: 'sent', value: resposne.Bytes_sent }
        ];
    }

    private async buildSession(resposne: Record<string, number | string>, now: string): Promise<DashBoardItem[]> {
        return [
            { now, type: 'count', value: resposne.Threads_connected },
            { now, type: 'running', value: resposne.Threads_running },
            { now, type: 'sleep', value: Number(resposne.Threads_connected) - Number(resposne.Threads_running) }
        ];
    }

    private async buildQueries(resposne: Record<string, number | string>, now: string): Promise<DashBoardItem[]> {
        return [
            { now, type: 'insert', value: resposne.Com_insert },
            { now, type: 'update', value: resposne.Com_update },
            { now, type: 'delete', value: resposne.Com_delete },
            { now, type: 'select', value: resposne.Com_select },
            { now, type: 'read', value: resposne.Innodb_rows_read },
        ];

    }



}




