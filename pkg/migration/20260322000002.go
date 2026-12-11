// Vikunja is a to-do list application to facilitate your life.
// Copyright 2018-present Vikunja and contributors. All rights reserved.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

package migration

import (
	"src.techknowlogick.com/xormigrate"
	"xorm.io/xorm"
)

type fridgeflowData20260322 struct {
	DataType    string `xorm:"varchar(50) not null pk"`
	JSONData    string `xorm:"text not null"`
	Updated     int64  `xorm:"updated not null"`
	UpdatedByID int64  `xorm:"bigint not null"`
}

func (fridgeflowData20260322) TableName() string {
	return "fridgeflow_data"
}

func init() {
	migrations = append(migrations, &xormigrate.Migration{
		ID:          "20260322000002",
		Description: "Add fridgeflow_data table for shared meal planner state",
		Migrate: func(tx *xorm.Engine) error {
			return tx.Sync2(fridgeflowData20260322{})
		},
		Rollback: func(tx *xorm.Engine) error {
			return tx.DropTables(fridgeflowData20260322{})
		},
	})
}
