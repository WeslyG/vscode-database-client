<template>
    <div style="display: flex;">
        <el-pagination @size-change="changePageSize"
            @current-change="page=>$emit('changePage',page,true)"
            @next-click="()=>$emit('changePage',1)"
            @prev-click="()=>$emit('changePage',-1)"
            :current-page="page.pageNum"
            @update:current-page="value => page.pageNum = value"
            :page-size="page.pageSize"
            :layout="page.total!=null?'prev,pager, next, total':'prev, next'"
            :total="page.total">
        </el-pagination>
    </div>
  </template>
  
  <script>
  import { getVscodeEvent } from "../../util/vscode";

  export default {
    props: ["page"],
    data() {
      return {
      };
    },
    methods: {
      changePageSize(size) {
        this.page.pageSize = size;
        getVscodeEvent().emit("changePageSize", size);
        this.changePage(0);
      },
    },
    watch: {
    },
  };
  </script>
  
  <style scoped>
  
.el-button--small.is-circle {
    padding: 6px;
  }
  
  .el-button--default {
    display: inline-flex;
    align-items: center;
    font-size: 13px;
    margin-left: 7px;
    .el-icon + span {
      margin-left: 0px;
    }
  }
  
  .el-button:focus{
    color: inherit !important;
    background-color: var(--vscode-editor-background);
  }
  
  .el-pagination {
    padding: 0;
  }
  :deep(.left-search-input .el-input--small .el-input__inner) {
    height: 29px;
  }
  
  .delete-button.el-button:hover {
    color: #ff4040;
  }
  
  </style>
  
  <style>
  .el-pagination span,.el-pagination li,
  .btn-prev i,.btn-next i{
    line-height: 27px !important;
  }
  </style>
